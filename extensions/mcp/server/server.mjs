import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { channel, port, validKey } from "./channel.mjs";

const secret = process.env.CANDO_MCP_KEY;
if (!validKey(secret)) throw new Error("请设置 CANDO_MCP_KEY（从 CanDo 插件设置中复制）");
const bridge = new WebSocketServer({ host: "127.0.0.1", port, maxPayload: 16 * 1024 * 1024 });
const pending = new Map();
let active;
bridge.on("connection", socket => {
  socket.on("error", () => socket.terminate());
  socket.on("close", () => {
    if (active?.socket !== socket) return;
    active = undefined;
    for (const finish of pending.values()) finish({ error: "连接中断，操作结果未知，请先查询确认" });
  });
  channel(socket, secret, "server", send => {
    if (active) return socket.close();
    active = { socket, send };
  }, message => {
    if (active?.socket === socket) pending.get(message.id)?.(message);
  });
});

const server = new McpServer({ name: "cando", version: "1.0.0" });
server.server.onclose = () => {
  for (const socket of bridge.clients) socket.terminate();
  bridge.close();
};

function register(name, description, shape, readOnlyHint = false) {
  server.registerTool(name, {
    description, inputSchema: z.strictObject(shape),
    annotations: { readOnlyHint, destructiveHint: name === "cando_delete_task", openWorldHint: false },
  }, async args => {
    if (!active) throw new Error("CanDo 未连接，请启动新版桌面端、启用 MCP 插件并核对配对密钥");
    const id = crypto.randomUUID();
    const result = await new Promise(resolve => {
      const timer = setTimeout(() => finish({ error: "操作超时，结果未知，请先查询确认" }), 12000);
      function finish(message) {
        clearTimeout(timer);
        pending.delete(id);
        resolve(message);
      }
      pending.set(id, finish);
      active.send({ id, name, args, expires: Date.now() + 12000 });
    });
    if (result.error) throw new Error(result.error);
    return { content: [{ type: "text", text: JSON.stringify(result.value) }] };
  });
}

const dateKey = z.iso.date().nullable().describe("YYYY-MM-DD，长期待办传 null");
const target = { dateKey, id: z.string().min(1) };
const title = z.string().trim().min(1).max(500);
const details = {
  note: z.string().max(50000).optional(),
  color: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).optional().describe("六位十六进制颜色，空字符串清除"),
  done: z.boolean().optional(),
};
register("cando_list_tasks", "查询待办。省略日期查全部，返回编辑所需的 id 和 dateKey。关键词匹配标题与备注。", {
  dateKey: dateKey.optional(), keyword: z.string().optional(), done: details.done,
  id: target.id.optional(), offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(100).optional(),
}, true);
register("cando_create_task", "创建日期待办或长期待办", { dateKey, title, ...details });
register("cando_update_task", "仅修改指定字段，done 可完成或重新打开待办", {
  ...target, title: title.optional(), ...details,
});
register("cando_delete_task", "永久删除一条待办，需用户明确要求", { ...target, confirm: z.literal(true) });
register("cando_get_settings", "读取可修改的 CanDo 桌面设置", {}, true);
register("cando_update_settings", "修改背景不透明度、班休标记、跟随壁纸、文字跟色或窗口模式", {
  backgroundOpacity: z.number().int().min(0).max(100).optional(),
  showWorkRestBadges: z.boolean().optional(), followWallpaper: z.boolean().optional(),
  followWallpaperText: z.boolean().optional(),
  pinMode: z.enum(["floating", "normal", "desktop"]).optional().describe("置顶、普通、贴桌面"),
});
await server.connect(new StdioServerTransport());
