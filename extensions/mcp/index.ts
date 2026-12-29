import type { ExtensionAPI, ExtensionTask, TaskPatch, ExtensionSettings } from "../../src/extensions/types";
import { Channel, invoke } from "@tauri-apps/api/core";
import { openSession } from "./server/server.mjs";
import { mountSetup } from "./setup";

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

export async function execute(api: ExtensionAPI, name: string, args: Args) {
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

type Frame = { id: number; line: string | null };

export async function init(api: ExtensionAPI) {
  const sessions = new Map<number, ReturnType<typeof openSession>>();
  const channel = new Channel<Frame>();
  let status: HTMLElement | undefined;
  const refresh = () => {
    if (status) status.textContent = sessions.size ? "已连接 " + sessions.size + " 个客户端" : "已就绪，等待客户端连接";
  };
  channel.onmessage = ({ id, line }) => {
    if (api.signal.aborted) return;
    if (line === null) {
      void sessions.get(id)?.close();
      sessions.delete(id);
      refresh();
      return;
    }
    let session = sessions.get(id);
    if (!session) {
      session = openSession(
        (name: string, args: Args) => execute(api, name, args),
        (reply: string) => invoke("mcp_send", { id, line: reply }),
      );
      sessions.set(id, session);
      refresh();
    }
    void session.receive(line).catch(console.warn);
  };
  const [exe, id] = await invoke<[string, number]>("mcp_start", { channel });
  if (api.signal.aborted) return invoke<void>("mcp_stop", { id });
  api.onCleanup(() => {
    void invoke("mcp_stop", { id }).catch(console.warn);
    for (const session of sessions.values()) void session.close();
    sessions.clear();
  });
  api.ui.registerPanel({
    id: "setup", slot: "settings", title: "本机 MCP 服务",
    mount(container) {
      status = mountSetup(container, exe);
      refresh();
      return () => { status = undefined; };
    },
  });
}
