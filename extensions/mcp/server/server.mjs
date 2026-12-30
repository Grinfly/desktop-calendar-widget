import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function createServer(execute) {
  const server = new McpServer({ name: "cando", version: "2.2.0" });

  function register(name, description, shape, readOnlyHint = false) {
    server.registerTool(name, {
      description, inputSchema: z.strictObject(shape),
      annotations: { readOnlyHint, destructiveHint: name === "cando_delete_task" || name === "cando_move_task", openWorldHint: false },
    }, async args => {
      const value = await execute(name, args);
      return { content: [{ type: "text", text: JSON.stringify(value) }] };
    });
  }

  const dateKey = z.iso.date().nullable().describe("YYYY-MM-DD，长期待办传 null");
  const target = { dateKey, id: z.string().min(1) };
  const title = z.string().trim().min(1).max(500);
  const details = {
    archived: z.boolean().optional().describe("仅长期待办，true 归档，false 恢复。与完成状态独立"),
    note: z.string().max(50000).optional(),
    color: z.string().max(32).optional().describe("背景色：暖杏 peach、沙米 sand、薄荷 sage、天青 sky、雾玫 rose、淡紫 lavender、柠黄 lemon（黄色、yellow）。#RRGGBB 匹配最接近的色板颜色，空字符串恢复默认。"),
    done: z.boolean().optional(),
  };
  register("cando_list_tasks", "查询待办。省略日期查全部，返回 id、dateKey 和已记录的 UTC 时间。关键词匹配标题与备注。", {
    dateKey: dateKey.optional(), keyword: z.string().optional(), done: details.done,
    archived: z.boolean().optional().describe("只筛选长期待办的归档状态"),
    timeField: z.enum(["createdAt", "updatedAt", "completedAt", "archivedAt", "lastEditedAt"]).optional()
      .describe("创建、编辑、完成、归档或最后编辑（未编辑时取创建时间）。排除时间未知的记录。"),
    from: z.iso.datetime({ offset: true }).optional().describe("含起点，带时区 ISO 时间，需指定 timeField"),
    to: z.iso.datetime({ offset: true }).optional().describe("不含终点，带时区 ISO 时间，需指定 timeField"),
    id: target.id.optional(), offset: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }, true);
  register("cando_create_task", "创建日期待办或长期待办", { dateKey, title, ...details });
  register("cando_update_task", "仅修改指定字段，done 可完成或重新打开待办", {
    ...target, title: title.optional(), ...details,
  });
  const transfer = {
    ...target,
    toDateKey: dateKey.describe("目标日期 YYYY-MM-DD，转入长期待办传 null"),
    allowDuplicate: z.boolean().optional().describe("仅在用户确认保留目标同名待办时传 true，默认拒绝重复"),
  };
  register("cando_move_task", "移动原待办，保留 ID、备注、图片、颜色、完成状态和创建时间。dateKey 为来源，长期传 null。请勿用新建再删除代替移动。有提醒或已归档时先询问用户。", transfer);
  register("cando_copy_task", "复制为新的未完成待办，保留备注、图片及颜色，原项不变。不复制提醒和归档状态。dateKey 为来源，长期传 null。", transfer);
  register("cando_delete_task", "永久删除一条待办，需用户明确要求", { ...target, confirm: z.literal(true) });
  register("cando_get_settings", "读取可修改的 CanDo 桌面设置", {}, true);
  register("cando_update_settings", "修改背景不透明度、班休标记、跟随壁纸、文字跟色或窗口模式", {
    backgroundOpacity: z.number().int().min(0).max(100).optional(),
    showWorkRestBadges: z.boolean().optional(), followWallpaper: z.boolean().optional(),
    followWallpaperText: z.boolean().optional(),
    pinMode: z.enum(["floating", "normal", "desktop"]).optional().describe("置顶、普通、贴桌面"),
  });
  return server;
}

export function openSession(execute, sendLine) {
  const server = createServer(execute);
  const transport = {
    async start() {},
    async close() { transport.onclose?.(); },
    send: message => sendLine(JSON.stringify(message)),
  };
  const ready = server.connect(transport);
  return {
    async receive(line) {
      await ready;
      let message;
      try { message = JSON.parse(line); }
      catch {
        return transport.send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } });
      }
      transport.onmessage(message);
    },
    close: () => server.close(),
  };
}
