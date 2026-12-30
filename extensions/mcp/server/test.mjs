import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server.mjs";
import { build } from "esbuild";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const bundle = await build({
  stdin: { resolveDir: root, contents: 'export * from "./src/extensions/runtime"; export * from "./src/extensions/taskApi"; export * as plugin from "./extensions/mcp/index"; export * from "./extensions/mcp/setup";' },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { ExtensionRuntime, applyTaskCommand, listExtensionTasks, plugin, setupText } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));

test("宿主独立验证设置权限和字段范围", async t => {
  const apis = new Map();
  const settings = { backgroundOpacity: 88, position: { x: 1 } };
  const runtime = new ExtensionRuntime({
    readSettings: () => settings,
    writeSettings: async patch => Object.assign(settings, patch),
  }, { getItem: () => null }, async ({ id }) => ({
    init(api) { apis.set(id, api); },
  }), () => {});
  t.after(() => runtime.dispose());
  await runtime.start([manifest, { ...manifest, id: "restricted", capabilities: ["tasks:read"] }]);
  const restricted = apis.get("restricted");
  assert.throws(() => restricted.settings.get(), /settings:read/);
  await assert.rejects(restricted.settings.update({ backgroundOpacity: 10 }), /settings:write/);
  assert.throws(() => restricted.tasks.flush(), /tasks:write/);
  const api = apis.get("mcp");
  assert.ok(!("position" in api.settings.get()));
  for (const patch of [{ position: {} }, { pinMode: "bad" }, { followWallpaper: 1 },
    { backgroundOpacity: 1.5 }, { backgroundOpacity: 20, replaceSystemClock: true }, {}]) {
    await assert.rejects(api.settings.update(patch));
  }
  assert.equal(settings.backgroundOpacity, 88);
});

test("含空格与中文的路径可直接生成免密配置", () => {
  const exe = "C:/Program Files/蚕豆/CanDo.exe";
  const { prompt, config, command } = setupText(exe);
  assert.deepEqual(JSON.parse(config).mcpServers.cando, { command: exe, args: ["--mcp"] });
  assert.equal(command, '"' + exe + '" --mcp');
  assert.ok(prompt.includes(exe) && prompt.includes("cando_get_settings"));
});

test("MCP 客户端与插件工具", async t => {
  const client = new Client({ name: "test", version: "1" });
  const call = (name, args = {}) => client.callTool({ name: "cando_" + name, arguments: args });
  async function ok(name, args) {
    const result = await call(name, args);
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  let data = { tasks: {}, settings: { backgroundOpacity: 100, position: { x: 12 } } };
  let failSave = false;
  let api;
  async function start() {
    const runtime = new ExtensionRuntime({
      listTasks: date => listExtensionTasks(data, date),
      writeTask: command => { data = applyTaskCommand(data, command); },
      flush: async () => { if (failSave) throw Error("保存失败"); },
      readSettings: () => data.settings,
      writeSettings: async patch => Object.assign(data.settings, patch),
    }, { getItem: () => null },
    async () => ({ init(value) { api = value; } }), () => {});
    t.after(() => runtime.dispose());
    await runtime.start([manifest]);
    assert.equal(runtime.states[0].status, "active", runtime.states[0].error);
    return runtime;
  }
  const app = await start();
  const [left, right] = InMemoryTransport.createLinkedPair();
  const server = createServer((name, args) => plugin.execute(api, name, args));
  await server.connect(right);
  await client.connect(left);
  t.after(() => client.close());
  assert.equal((await client.listTools()).tools.length, 8);
  assert.deepEqual(await ok("get_settings"), { backgroundOpacity: 100 });
  assert.equal((await ok("update_settings", { backgroundOpacity: 72 })).backgroundOpacity, 72);
  assert.equal((await call("update_settings", { backgroundOpacity: 200 })).isError, true);
  assert.equal((await call("update_settings", { position: {} })).isError, true);
  assert.equal((await call("create_task", { dateKey: "2026-02-30", title: "错" })).isError, true);
  for (const dateKey of [null, "2026-12-30"]) {
    assert.equal((await call("create_task", { dateKey, title: "错误颜色", color: "#abc" })).isError, true);
    const { id, color } = await ok("create_task", { dateKey, title: "开会", note: "讨论预算", color: "黄色" });
    assert.equal(color, "lemon");
    const target = { dateKey, id };
    const created = (await ok("list_tasks", target)).items[0];
    assert.ok(Date.parse(created.createdAt));
    assert.equal(created.updatedAt, undefined);
    assert.equal((await ok("update_task", { ...target, note: "讨论预算" })).updatedAt, undefined);
    assert.equal((await call("update_task", { ...target, createdAt: created.createdAt })).isError, true);
    const finished = await ok("update_task", { ...target, done: true });
    assert.ok(finished.completedAt);
    assert.equal(finished.updatedAt, undefined);
    const filter = { ...target, timeField: "completedAt" };
    assert.equal((await ok("list_tasks", { ...filter, from: finished.completedAt })).total, 1);
    assert.equal((await ok("list_tasks", { ...filter, to: finished.completedAt })).total, 0);
    if (dateKey === null) {
      const archived = await ok("update_task", { ...target, archived: true });
      assert.equal(archived.completedAt, finished.completedAt);
      assert.ok(archived.archivedAt);
      assert.equal((await ok("list_tasks", { archived: true, timeField: "archivedAt" })).total, 1);
      assert.equal((await ok("update_task", { ...target, archived: false })).archivedAt, undefined);
    } else assert.equal((await call("update_task", { ...target, archived: true })).isError, true);
    assert.equal((await ok("update_task", { ...target, done: false })).completedAt, undefined);
    const edited = await ok("update_task", { ...target, note: "讨论预算明细" });
    assert.equal(edited.createdAt, created.createdAt);
    assert.ok(edited.updatedAt);
    for (const [input, expected] of [["蓝色", "sky"], ["柠黄", "lemon"], ["yellow", "lemon"],
      ["#FFFF00", "lemon"], ["#c9b03a", "lemon"], ["sage", "sage"], ["", ""]]) {
      assert.equal((await ok("update_task", { ...target, color: input })).color, expected);
    }
    assert.equal((await call("update_task", { ...target, color: "unknown" })).isError, true);
    assert.equal((await ok("update_task", { ...target, done: true, title: "周会" })).done, true);
    assert.equal((await ok("list_tasks", { dateKey, done: true, keyword: "预算" })).items[0].title, "周会");
    assert.equal((await call("delete_task", target)).isError, true);
    assert.equal((await ok("delete_task", { ...target, confirm: true })).deleted, true);
    assert.equal((await call("update_task", { ...target, done: false })).isError, true);
  }
  assert.equal((await ok("list_tasks")).total, 0);
  const original = { id: "photo", title: "图文", note: "说明[图片1]", noteImages: ["data:image/png;base64,AAAA"],
    color: "lemon", done: true, createdAt: "2025-01-01T00:00:00.000Z", completedAt: "2025-02-01T00:00:00.000Z" };
  const day = "2026-12-30", other = "2026-12-31";
  const transfer = { dateKey: null, id: original.id, toDateKey: day };
  data.longTermTasks = [original];
  for (const key of ["reminder", "archived"]) {
    data.longTermTasks = [{ ...original, [key]: key === "archived" ? true : { enabled: true } }];
    assert.equal((await call("move_task", transfer)).isError, true);
    assert.equal(data.longTermTasks.length, 1);
  }
  data.longTermTasks = [original];
  assert.equal((await call("move_task", { ...transfer, toDateKey: "2026-02-30" })).isError, true);
  const copy = await ok("copy_task", transfer);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.done, false);
  assert.notEqual(copy.createdAt, original.createdAt);
  assert.equal(copy.completedAt, undefined);
  assert.deepEqual(data.tasks[day][0].noteImages, original.noteImages);
  assert.deepEqual(data.longTermTasks, [original]);
  assert.equal((await call("move_task", transfer)).isError, true);
  assert.equal((await call("copy_task", transfer)).isError, true);
  assert.equal(data.tasks[day].length, 1);
  const moved = await ok("move_task", { ...transfer, allowDuplicate: true });
  assert.equal(moved.imageCount, 1);
  assert.equal(moved.noteImages, undefined);
  assert.deepEqual(data.tasks[day][1], original);
  assert.equal(data.longTermTasks.length, 0);
  assert.equal((await call("move_task", transfer)).isError, true);
  await ok("move_task", { ...transfer, dateKey: day, toDateKey: other });
  assert.deepEqual(data.tasks[other], [original]);
  await ok("move_task", { ...transfer, dateKey: other, toDateKey: null });
  assert.deepEqual(data.longTermTasks, [original]);
  assert.equal(data.tasks[other].length, 0);
  failSave = true;
  assert.match((await call("create_task", { dateKey: null, title: "测试" })).content[0].text, /保存失败/);
  app.dispose();
  assert.equal((await call("list_tasks")).isError, true);
});

test("已安装 CanDo --mcp 只读联调", { skip: !process.env.CANDO_TEST_EXE, timeout: 15000 }, async t => {
  const client = new Client({ name: "cando-smoke", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.env.CANDO_TEST_EXE, args: ["--mcp"] }));
  assert.equal((await client.listTools()).tools.length, 8);
  const result = await client.callTool({ name: "cando_get_settings", arguments: {} });
  assert.equal(typeof JSON.parse(result.content[0].text).backgroundOpacity, "number");
});
