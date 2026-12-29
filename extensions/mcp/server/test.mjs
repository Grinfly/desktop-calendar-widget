import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { build } from "esbuild";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const bundle = await build({
  stdin: { resolveDir: root, contents: 'export * from "./src/extensions/runtime"; export * from "./src/extensions/taskApi"; export * as plugin from "./extensions/mcp/index";' },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { ExtensionRuntime, applyTaskCommand, listExtensionTasks, plugin } =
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

test("MCP stdio ↔ CanDo 插件与宿主", { timeout: 20000 }, async t => {
  const key = randomBytes(32).toString("hex");
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [process.env.CANDO_TEST_SERVER || fileURLToPath(new URL("server.mjs", import.meta.url))],
    env: { CANDO_MCP_KEY: key },
  }));
  t.after(() => client.close());
  assert.equal((await client.listTools()).tools.length, 6);
  const call = (name, args = {}) => client.callTool({ name: "cando_" + name, arguments: args });
  async function ok(name, args) {
    const result = await call(name, args);
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  let data = { tasks: {}, settings: { backgroundOpacity: 100, position: { x: 12 } } };
  let failSave = false;
  async function start(secret) {
    const runtime = new ExtensionRuntime({
      listTasks: date => listExtensionTasks(data, date),
      writeTask: command => { data = applyTaskCommand(data, command); },
      flush: async () => { if (failSave) throw Error("保存失败"); },
      readSettings: () => data.settings,
      writeSettings: async patch => Object.assign(data.settings, patch),
    }, { getItem: k => k === "cando:extension-data:mcp" ? JSON.stringify({ key: secret }) : null },
    async () => plugin, () => {});
    t.after(() => runtime.dispose());
    await runtime.start([manifest]);
    assert.equal(runtime.states[0].status, "active", runtime.states[0].error);
    return runtime;
  }
  const bad = await start("0".repeat(64));
  await wait(250);
  assert.equal((await call("get_settings")).isError, true);
  bad.dispose();
  const app = await start(key);
  for (let i = 0; i < 40 && (await call("get_settings")).isError; i++) await wait(100);
  assert.deepEqual(await ok("get_settings"), { backgroundOpacity: 100 });
  assert.equal((await ok("update_settings", { backgroundOpacity: 72 })).backgroundOpacity, 72);
  assert.equal((await call("update_settings", { backgroundOpacity: 200 })).isError, true);
  assert.equal((await call("update_settings", { position: {} })).isError, true);
  assert.equal((await call("create_task", { dateKey: "2026-02-30", title: "错" })).isError, true);
  for (const dateKey of [null, "2026-12-30"]) {
    const { id } = await ok("create_task", { dateKey, title: "开会", note: "讨论预算" });
    const target = { dateKey, id };
    assert.equal((await ok("update_task", { ...target, done: true, title: "周会" })).done, true);
    assert.equal((await ok("list_tasks", { dateKey, done: true, keyword: "预算" })).items[0].title, "周会");
    assert.equal((await call("delete_task", target)).isError, true);
    assert.equal((await ok("delete_task", { ...target, confirm: true })).deleted, true);
    assert.equal((await call("update_task", { ...target, done: false })).isError, true);
  }
  assert.equal((await ok("list_tasks")).total, 0);
  failSave = true;
  assert.match((await call("create_task", { dateKey: null, title: "测试" })).content[0].text, /保存失败/);
  app.dispose();
  await wait(100);
  assert.equal((await call("list_tasks")).isError, true);
});
