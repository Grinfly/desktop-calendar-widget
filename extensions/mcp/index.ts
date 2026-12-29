import type { ExtensionAPI, ExtensionTask, TaskPatch, ExtensionSettings } from "../../src/extensions/types";
import { channel, port, validKey } from "./server/channel.mjs";

type Args = TaskPatch & Partial<ExtensionSettings> & {
  dateKey: string | null;
  id: string;
  keyword?: string;
  limit?: number;
  offset?: number;
  confirm?: boolean;
};

function record({ dateKey, task }: ExtensionTask) {
  const { noteImages, ...fields } = task;
  return { dateKey, ...fields, imageCount: noteImages?.length ?? 0 };
}

async function execute(api: ExtensionAPI, name: string, args: Args) {
  if (name === "cando_get_settings") return api.settings.get();
  if (name === "cando_update_settings") {
    await api.settings.update(args);
    return api.settings.get();
  }
  const { dateKey, id, ...patch } = args;
  if (name === "cando_list_tasks") {
    const { offset = 0, limit = 50, done, keyword = "" } = args;
    const matches = api.tasks.list(dateKey).filter(({ task }) =>
      (!id || task.id === id) && (done === undefined || task.done === done) &&
      (task.title + "\n" + task.note).toLowerCase().includes(keyword.toLowerCase()));
    return { total: matches.length, items: matches.slice(offset, offset + limit).map(record) };
  }
  const find = (key: string) => {
    const item = api.tasks.list(dateKey).find(entry => entry.task.id === key);
    if (!item) throw new Error("未找到待办，请核对日期和 ID");
    return record(item);
  };
  let key = id;
  if (name === "cando_create_task") {
    key = api.tasks.create(dateKey, args.title!);
    if (Object.keys(patch).length > 1) api.tasks.update(dateKey, key, patch);
  } else if (name === "cando_update_task") {
    find(id);
    if (!Object.keys(patch).length) throw new Error("请提供要修改的字段");
    api.tasks.update(dateKey, id, patch);
  } else if (name === "cando_delete_task" && args.confirm === true) {
    find(id);
    api.tasks.remove(dateKey, id);
  } else throw new Error("操作无效或未确认");
  const result = name === "cando_delete_task" ? { deleted: true, dateKey, id } : find(key);
  await api.tasks.flush();
  return result;
}

export function init(api: ExtensionAPI) {
  let secret = api.storage.get<string>("key");
  let socket: WebSocket | undefined;
  let label: HTMLElement | undefined;
  let status = "等待 MCP 客户端连接";
  function report(text: string) {
    status = text;
    if (label) label.textContent = text;
  }
  function connect() {
    if (socket || !validKey(secret) || api.signal.aborted) return;
    const ws = socket = new WebSocket("ws://127.0.0.1:" + port);
    ws.onclose = () => {
      if (ws !== socket) return;
      socket = undefined;
      report("未连接，请检查客户端和配对密钥");
    };
    ws.onopen = () => {
      if (ws !== socket) return ws.close();
      channel(ws, secret, "app", () => report("已连接本机 MCP 客户端"),
        async ({ id, name, args, expires }: { id: string; name: string; args: Args; expires: number },
          send: (message: unknown) => void) => {
          if (ws !== socket || api.signal.aborted) return;
          try {
            if (!(Date.now() < expires)) throw new Error("请求已过期");
            send({ id, value: await execute(api, name, args) });
          } catch (error) {
            send({ id, error: String(error) });
          }
        });
    };
  }
  function reset() {
    socket?.close();
    socket = undefined;
    report("等待 MCP 客户端连接");
    connect();
  }
  api.ui.registerPanel({
    id: "pair", title: "MCP 本机配对", slot: "settings",
    mount(container) {
      label = document.createElement("div");
      label.textContent = status;
      label.className = "extension-status";
      const key = document.createElement("input");
      key.readOnly = true;
      key.type = "password";
      key.style.cssText = "width:100%;color:inherit;background:var(--field-bg);border:1px solid var(--border);padding:3px;border-radius:4px";
      key.setAttribute("aria-label", "CANDO_MCP_KEY");
      key.value = secret ?? "";
      const copy = document.createElement("button");
      copy.textContent = "复制密钥";
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(key.value);
          copy.textContent = "已复制";
        } catch {
          key.type = "text";
          key.select();
          copy.textContent = "请按 Ctrl+C";
        }
      };
      const rotate = document.createElement("button");
      function refresh() {
        rotate.textContent = secret ? "重置密钥" : "生成密钥";
        key.hidden = copy.hidden = !secret;
      }
      refresh();
      rotate.onclick = () => {
        const next = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
        api.storage.set("key", next);
        key.type = "password";
        key.value = secret = next;
        copy.textContent = "复制密钥";
        refresh();
        reset();
      };
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;gap:6px;margin-top:6px";
      copy.className = rotate.className = "settings-action-button";
      actions.append(copy, rotate);
      const hint = document.createElement("p");
      hint.className = "settings-hint";
      hint.textContent = "将密钥填入客户端的 CANDO_MCP_KEY。重置后旧密钥立即失效。";
      container.append(label, hint, key, actions);
      return () => { label = undefined; container.replaceChildren(); };
    },
  });
  api.timers.setInterval(connect, 2500);
  connect();
  return () => { socket?.close(); socket = undefined; };
}
