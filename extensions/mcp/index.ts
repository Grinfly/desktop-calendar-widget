import { TASK_COLORS } from "../../src/lib/taskColors";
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
  toDateKey?: string | null;
  allowDuplicate?: boolean;
  timeField?: "createdAt" | "updatedAt" | "completedAt" | "archivedAt" | "lastEditedAt";
  from?: string;
  to?: string;
};

function record({ dateKey, task }: ExtensionTask) {
  const { noteImages, ...fields } = task;
  return { dateKey, ...fields, imageCount: noteImages?.length ?? 0 };
}

const aliases = new Map([
  ["yellow", "lemon"], ["黄", "lemon"], ["黄色", "lemon"], ["柠檬黄", "lemon"],
  ["橙色", "peach"], ["米色", "sand"], ["绿色", "sage"], ["蓝色", "sky"],
  ["粉色", "rose"], ["红色", "rose"], ["紫色", "lavender"], ["default", ""],
]);

function paletteColor(input: string): string {
  const value = input.trim().toLowerCase();
  const id = aliases.get(value) ?? value;
  const exact = TASK_COLORS.find(color => color.id === id || color.label === id);
  if (exact) return exact.id;
  if (!/^#[0-9a-f]{6}$/.test(value)) throw new Error("颜色无效，请使用内置色名、色板 ID 或 #RRGGBB");

  // Older clients send RGB. Store the closest native swatch, never a raw hex string.
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const target = rgb(value);
  let closest = "";
  let best = Infinity;
  for (const { id, dot } of TASK_COLORS) {
    if (!id) continue;
    const distance = rgb(dot).reduce((sum, channel, i) => sum + (channel - target[i]) ** 2, 0);
    if (distance < best) {
      closest = id;
      best = distance;
    }
  }
  return closest;
}

export async function execute(api: ExtensionAPI, name: string, args: Args) {
  if (name === "cando_get_settings") return api.settings.get();
  if (name === "cando_update_settings") {
    await api.settings.update(args);
    return api.settings.get();
  }
  const { dateKey, id, timeField, from, to, ...patch } = args;
  if (name === "cando_list_tasks") {
    const { offset = 0, limit = 50, done, keyword = "" } = args;
    if ((from || to) && !timeField) throw new Error("请指定 timeField");
    const start = from ? Date.parse(from) : -Infinity;
    const end = to ? Date.parse(to) : Infinity;
    if (!(start < end)) throw new Error("时间范围无效");
    const matches = api.tasks.list(dateKey).filter(({ task, dateKey: day }) => {
      if (id && task.id !== id || done !== undefined && task.done !== done) return false;
      if (args.archived !== undefined && (day !== null || !!task.archived !== args.archived)) return false;
      if (timeField) {
        const stamp = timeField === "lastEditedAt" ? task.updatedAt ?? task.createdAt : task[timeField];
        const time = stamp ? Date.parse(stamp) : NaN;
        if (!(time >= start && time < end)) return false;
      }
      return (task.title + "\n" + task.note).toLowerCase().includes(keyword.toLowerCase());
    });
    return { total: matches.length, items: matches.slice(offset, offset + limit).map(record) };
  }
  if (patch.color !== undefined) patch.color = paletteColor(patch.color);
  const find = (key: string, day = dateKey) => {
    const item = api.tasks.list(day).find(entry => entry.task.id === key);
    if (!item) throw new Error("未找到待办，请核对日期和 ID");
    return record(item);
  };
  if (name === "cando_move_task" || name === "cando_copy_task") {
    if (args.toDateKey === undefined) throw new Error("请指定目标日期或 null");
    const action = name === "cando_move_task" ? "move" : "copy";
    const targetId = api.tasks[action](dateKey, id, args.toDateKey, args.allowDuplicate);
    const item = find(targetId, args.toDateKey);
    await api.tasks.flush();
    return item;
  }
  let key = id;
  if (name === "cando_create_task") {
    const { title, ...initial } = patch;
    key = api.tasks.create(dateKey, title!, initial);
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
