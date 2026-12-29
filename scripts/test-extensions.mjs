import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const bundled = await build({
  stdin: {
    contents: 'export * from "./src/extensions/runtime.ts"; export * from "./src/extensions/categories.ts"; export * as calendar from "./extensions/lunar/index.ts"; export * from "./src/extensions/taskApi.ts"; export * from "./src/lib/textContrast.ts"; export * as typography from "./extensions/typography/index.ts"; export * as weather from "./extensions/world-invasion/index.ts";',
    resolveDir: root,
  },
  jsx: "automatic", loader: { ".css": "text", ".webp": "dataurl" },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { calendar, groupExtensions, ExtensionRuntime, compatibilityError, applyTaskCommand, listExtensionTasks, diffTasks, typography, weather,
  stableBackdrop, localTextStyle, backdropForRegion, blendRgb, classifyBackdrop, classifyBackdropRows, classifyBackdropSides, contrastingTextColor, hexToRgb, luminance } =
  await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

const manifest = (id, extra = {}) => ({ id, name: id, version: "1.0.0", entry: "index.js", description: "", apiVersion: 1, ...extra });
const memory = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
};
const fixture = (modules, storage = memory(), legacyColor = null) => {
  let data = { tasks: {}, longTermTasks: [], monthSummaries: {}, settings: {} };
  const runtime = new ExtensionRuntime({
    listTasks: (dateKey) => listExtensionTasks(data, dateKey),
    writeTask: (command) => { data = applyTaskCommand(data, command); },
    getLegacyTextColor: () => legacyColor,
  }, storage, async ({ id }) => {
    const value = modules[id];
    if (value instanceof Error) throw value;
    return typeof value === "function" ? value() : value;
  }, () => {});
  return { runtime, storage, get data() { return data; } };
};

test("旧扩展无版本字段仍可加载，日期文字和班休仍生效", async (t) => {
  let initialized = 0;
  const { runtime } = fixture({ lunar: { init() { initialized++; }, getDaySubLabel: () => "初一", getDayBadge: () => "rest" } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("lunar", { apiVersion: undefined })]);
  assert.equal(initialized, 1);
  assert.equal(runtime.getDaySubLabel(new Date()), "初一");
  assert.equal(runtime.getDayBadge(new Date()), "rest");
  assert.equal(runtime.hasDayBadges, true);
});

test("未来 API 和未知能力在执行插件代码前拦截", async (t) => {
  let imported = 0;
  const { runtime } = fixture({ future: () => { imported++; return {}; }, unknown: () => { imported++; return {}; } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("future", { apiVersion: 2 }), manifest("unknown", { capabilities: ["future:service"] })]);
  assert.equal(imported, 0);
  assert.deepEqual(runtime.states.map((item) => item.status), ["incompatible", "incompatible"]);
  assert.ok(compatibilityError(manifest("bad", { capabilities: "tasks:read" })));
});

test("单个导入和初始化失败不影响其他插件", async (t) => {
  const { runtime } = fixture({ missing: new Error("文件损坏"), broken: { init() { throw new Error("初始化失败"); } }, good: {} });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("missing"), manifest("broken"), manifest("good")]);
  assert.deepEqual(runtime.states.map((item) => item.status), ["error", "error", "active"]);
});

test("日期提供器抛错后隔离并继续使用下一个插件", async (t) => {
  const { runtime } = fixture({ bad: { getDaySubLabel() { throw new Error("日期失败"); } }, good: { getDaySubLabel: () => "生日" } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("bad"), manifest("good")]);
  assert.equal(runtime.getDaySubLabel(new Date()), "生日");
  assert.equal(runtime.states[0].status, "error");
});

test("初始化超时结束加载，晚到的清理仍执行", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish;
  let cleaned = 0;
  const { runtime } = fixture({ slow: { init: () => new Promise((resolve) => { finish = resolve; }) }, good: {} });
  t.after(() => runtime.dispose());
  const starting = runtime.start([manifest("slow"), manifest("good")]);
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(10_001);
  await starting;
  assert.equal(runtime.states[0].status, "error");
  assert.equal(runtime.states[1].status, "active");
  finish(() => { cleaned++; });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(cleaned, 1);
});

test("导入期间卸载运行时，不会迟到初始化", async () => {
  let resolveModule;
  let initialized = false;
  const { runtime } = fixture({ slow: () => new Promise((resolve) => { resolveModule = resolve; }) });
  const starting = runtime.start([manifest("slow")]);
  runtime.dispose();
  await starting;
  resolveModule({ init() { initialized = true; } });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(initialized, false);
});

test("插件存储隔离且重启后保留，特殊键不会修改原型", async (t) => {
  const apis = {};
  const { runtime, storage } = fixture({ a: { init(api) { apis.a = api; } }, b: { init(api) { apis.b = api; } } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("a"), manifest("b")]);
  apis.a.storage.set("progress", { count: 3 });
  apis.b.storage.set("progress", 8);
  apis.a.storage.set("__proto__", { safe: true });
  const read = apis.a.storage.get("progress");
  read.count = 100;
  assert.deepEqual(apis.a.storage.get("progress"), { count: 3 });
  assert.deepEqual(apis.a.storage.get("__proto__"), { safe: true });
  assert.equal(apis.b.storage.get("progress"), 8);
  runtime.dispose();
  const other = fixture({ a: { init(api) { apis.a = api; } } }, storage);
  t.after(() => other.runtime.dispose());
  await other.runtime.start([manifest("a")]);
  assert.deepEqual(apis.a.storage.get("progress"), { count: 3 });
  apis.a.storage.remove("progress");
  assert.equal(apis.a.storage.get("progress"), undefined);
  assert.throws(() => apis.a.storage.set("bad", undefined));
});

test("任务操作支持日期和长期待办，返回副本且保留已有备注图片", async (t) => {
  let api;
  const f = fixture({ tasks: { init(value) { api = value; } } });
  t.after(() => f.runtime.dispose());
  await f.runtime.start([manifest("tasks", { capabilities: ["tasks:read", "tasks:write"] })]);
  const id = api.tasks.create("2026-11-13", " 测试待办 ");
  const longId = api.tasks.create(null, "长期项目");
  f.data.tasks["2026-11-13"][0].noteImages = ["saved-image"];
  api.tasks.update("2026-11-13", id, { done: true, note: "进展" });
  api.tasks.update(null, longId, { title: "新标题" });
  const snapshot = api.tasks.list();
  snapshot[0].task.title = "不应改变原始任务";
  assert.equal(api.tasks.list("2026-11-13")[0].task.title, "测试待办");
  assert.deepEqual(api.tasks.list("2026-11-13")[0].task.noteImages, ["saved-image"]);
  assert.equal(api.tasks.list(null)[0].task.title, "新标题");
  api.tasks.remove("2026-11-13", id);
  api.tasks.remove(null, longId);
  assert.equal(api.tasks.list().length, 0);
});

test("任务入口拒绝非法日期、空标题及未知字段", async (t) => {
  let api;
  const { runtime } = fixture({ tasks: { init(value) { api = value; } } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("tasks", { capabilities: ["tasks:read", "tasks:write"] })]);
  for (const day of ["2026-02-30", "2026-13-01", "bad", undefined]) assert.throws(() => api.tasks.create(day, "任务"));
  assert.throws(() => api.tasks.create(null, " "));
  assert.throws(() => api.tasks.update(null, "id", { id: "overwrite" }));
  assert.throws(() => api.tasks.update(null, "id", { done: "yes" }));
  assert.throws(() => api.tasks.list("2026-02-29"));
});

test("未声明任务或面板能力时拒绝调用", async (t) => {
  let api;
  const { runtime } = fixture({ empty: { init(value) { api = value; } } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("empty")]);
  assert.throws(() => api.tasks.list(), /tasks:read/);
  assert.throws(() => api.tasks.create(null, "任务"), /tasks:write/);
  assert.throws(() => api.events.on("task:completed", () => {}), /tasks:read/);
  assert.throws(() => api.ui.registerPanel({}), /ui:panels/);
  assert.throws(() => api.ui.setAppearance(null), /ui:appearance/);
  assert.throws(() => api.ui.getLegacyTextColor(), /ui:appearance/);
});

test("外观设置实时更新，停用清除且重启后恢复已保存的颜色和字形", async (t) => {
  let api;
  const module = { init(value) { api = value; typography.init(value); } };
  const extension = manifest("typography", { capabilities: ["ui:panels", "ui:appearance"] });
  const { runtime, storage } = fixture({ typography: module }, undefined, "#ffcc00");
  t.after(() => runtime.dispose());
  await runtime.start([extension]);
  assert.deepEqual(runtime.appearance, { color: "#ffcc00", font: "default", style: "default" });
  assert.equal(runtime.panels[0].slot, "settings");

  const appearance = { color: null, font: "kai", style: "bold-italic", autoContrast: true };
  assert.throws(() => api.ui.setAppearance({ ...appearance, font: "url(evil)" }), /无效/);
  assert.throws(() => api.ui.setAppearance({ ...appearance, color: "red" }), /无效/);
  assert.throws(() => api.ui.setAppearance({ ...appearance, autoContrast: "yes" }), /无效/);
  api.storage.set("appearance", appearance);
  api.ui.setAppearance(appearance);
  assert.deepEqual(runtime.appearance, appearance);

  await runtime.setEnabled("typography", false);
  assert.equal(runtime.appearance, undefined);
  assert.equal(runtime.panels.length, 0);
  assert.throws(() => api.ui.setAppearance(appearance), /已停用/);
  await runtime.setEnabled("typography", true);
  assert.deepEqual(runtime.appearance, appearance);
  runtime.dispose();
  assert.equal(runtime.appearance, undefined);

  const reopened = fixture({ typography }, storage, "#ffcc00").runtime;
  t.after(() => reopened.dispose());
  await reopened.start([extension]);
  assert.deepEqual(reopened.appearance, appearance);
});

test("低透明度按壁纸调整文字，足够清晰时保留原色", () => {
  const card = [247, 243, 236];
  const dark = blendRgb([15, 18, 25], card, 0.2);
  const light = blendRgb([240, 228, 218], card, 0);
  const preferred = "#234068";
  const adjustedDark = contrastingTextColor(preferred, dark);
  assert.notEqual(adjustedDark, preferred);
  assert.equal(contrastingTextColor(preferred, light), preferred);
  assert.equal(contrastingTextColor(preferred, blendRgb(dark, card, 1)), preferred);
  const adjustedLight = contrastingTextColor("#ffffff", light);
  for (const [foreground, background] of [[adjustedDark, dark], [adjustedLight, light]]) {
    const values = [luminance(hexToRgb(foreground)), luminance(background)];
    const ratio = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
    assert.ok(ratio >= 4.5, `contrast ${ratio}`);
  }
});

test("背景按取样占比判断，达到 75% 时忽略少数异色点", () => {
  const card = [247, 243, 236];
  const white = [255, 255, 255];
  const lightGray = [220, 220, 220];
  const black = [0, 0, 0];
  const darkGray = [40, 40, 40];
  const repeat = (count, rgb) => Array(count).fill(rgb);
  assert.deepEqual(classifyBackdrop([...repeat(5, white), lightGray, black, black], card, 0),
    { background: lightGray, mixed: false });
  assert.deepEqual(classifyBackdrop([...repeat(5, black), darkGray, white, white], card, 0),
    { background: darkGray, mixed: false });
  assert.equal(classifyBackdrop([...repeat(5, white), ...repeat(3, black)], card, 0).mixed, true);
  assert.deepEqual(classifyBackdrop([black, white], card, 1), { background: card, mixed: false });
  assert.equal(classifyBackdrop([black, white], card, 0.8).mixed, false);
});

test("上方深底和下方浅底分别计算颜色，不把两个区域合成混色背景", () => {
  const dark = [18, 24, 40];
  const light = [250, 250, 250];
  const samples = [[0, 0.031, dark], [1, 0.09, dark], [0, 0.2, light], [1, 0.5, light], [0, 0.85, light], [1, 0.98, light]];
  const card = [247, 243, 236];
  const preferred = "#1c1a17";
  const header = classifyBackdrop(backdropForRegion(samples, 0, 0.15), card, 0);
  const content = classifyBackdrop(backdropForRegion(samples, 0.15, 0.8), card, 0);
  const footer = classifyBackdrop(backdropForRegion(samples, 0.8, 1), card, 0);
  assert.notEqual(contrastingTextColor(preferred, header.background), preferred);
  assert.equal(contrastingTextColor(preferred, content.background), preferred);
  assert.equal(contrastingTextColor(preferred, footer.background), preferred);
  assert.ok([header, content, footer].every((region) => !region.mixed));
});

test("同一排左右深浅相反时分开计算，整排同色或被不透明底色盖住时不分", () => {
  const white = [245, 245, 245];
  const black = [12, 12, 12];
  const card = [247, 243, 236];
  const samples = [[0, 0.25, white], [1, 0.25, black], [0, 0.65, white], [1, 0.65, white]];
  assert.deepEqual(classifyBackdropSides(samples, 0.1, 0.5, card, 0), { left: white, right: black });
  assert.equal(classifyBackdropSides(samples, 0.5, 0.8, card, 0), null);
  assert.equal(classifyBackdropSides(samples, 0.1, 0.5, card, 1), null);
  assert.equal(classifyBackdropSides([[0, 0.25, white]], 0.1, 0.5, card, 0), null);
});

test("同一内容区内连续的浅色和深色行分别调整，忽略单行干扰", () => {
  const white = [245, 245, 245];
  const black = [12, 12, 12];
  const card = [247, 243, 236];
  const samples = [[0, 0.2, white], [0, 0.3, white], [0, 0.5, white], [0, 0.7, black], [0, 0.85, black]];
  assert.deepEqual(classifyBackdropRows(samples, 0.1, 1, card, 0), [
    { top: 0.1, bottom: 0.6, background: white },
    { top: 0.6, bottom: 1, background: black },
  ]);
  assert.deepEqual(classifyBackdropRows(samples.slice(0, 4), 0.1, 1, card, 0), []);
  assert.deepEqual(classifyBackdropRows(samples, 0.1, 1, card, 1), []);
  const reverse = samples.map(([x, y, color]) => [x, y, color === white ? black : white]);
  assert.deepEqual(classifyBackdropRows(reverse, 0.1, 1, card, 0).map((row) => row.background), [black, white]);
});

test("任务差异以日期和 ID 定位，重复渲染不会重复产生事件", () => {
  const item = { dateKey: "2026-11-13", task: { id: "a", title: "任务", done: false, note: "" } };
  assert.deepEqual(diffTasks([item], structuredClone([item])), []);
  const completed = { ...item, task: { ...item.task, done: true } };
  assert.equal(diffTasks([item], [completed])[0].type, "updated");
  const otherDate = { ...item, dateKey: "2026-11-14" };
  assert.deepEqual(diffTasks([item], [otherDate]).map((change) => change.type), ["created", "removed"]);
  assert.equal(diffTasks([], [completed])[0].type, "created");
});

test("停用清理订阅、计时器和信号，重新启用不重复订阅", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const apis = [];
  let ticks = 0;
  let calls = 0;
  let cleaned = 0;
  let disposed = 0;
  const { runtime } = fixture({ a: () => ({
    init(api) {
      apis.push(api);
      api.timers.setInterval(() => { ticks++; }, 100);
      api.events.on("date:changed", () => { calls++; });
      return () => { cleaned++; };
    },
    dispose() { disposed++; },
  }) });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("a")]);
  t.mock.timers.tick(100);
  runtime.emit("date:changed", { dateKey: "2026-11-14" });
  assert.equal(ticks, 1);
  assert.equal(calls, 1);
  await runtime.setEnabled("a", false);
  assert.equal(apis[0].signal.aborted, true);
  assert.throws(() => apis[0].storage.set("late", true), /已停用/);
  t.mock.timers.tick(500);
  runtime.emit("date:changed", { dateKey: "2026-11-15" });
  assert.equal(ticks, 1);
  assert.equal(calls, 1);
  assert.equal(cleaned, 1);
  assert.equal(disposed, 1);
  await runtime.setEnabled("a", true);
  runtime.emit("date:changed", { dateKey: "2026-11-16" });
  assert.equal(calls, 2);
  runtime.dispose();
  runtime.dispose();
  assert.equal(cleaned, 2);
  assert.equal(disposed, 2);
});

test("停用状态重启后保留且不会执行入口", async (t) => {
  const first = fixture({ a: {} });
  await first.runtime.start([manifest("a")]);
  await first.runtime.setEnabled("a", false);
  first.runtime.dispose();
  let imported = false;
  const second = fixture({ a: () => { imported = true; return {}; } }, first.storage);
  t.after(() => second.runtime.dispose());
  await second.runtime.start([manifest("a")]);
  assert.equal(imported, false);
  assert.equal(second.runtime.states[0].status, "disabled");
});

test("某个订阅者抛错不阻止其他订阅者，事件数据各自独立", async (t) => {
  let received;
  const { runtime } = fixture({
    bad: { init(api) { api.events.on("date:changed", (value) => { value.dateKey = "被修改"; throw new Error("订阅失败"); }); } },
    good: { init(api) { api.events.on("date:changed", (value) => { received = value.dateKey; }); } },
  });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("bad"), manifest("good")]);
  runtime.emit("date:changed", { dateKey: "2026-11-14" });
  assert.equal(received, "2026-11-14");
  assert.equal(runtime.states[0].status, "error");
});

test("面板挂载清理只执行一次，停用后移除注册", async (t) => {
  let cleaned = 0;
  let removed = 0;
  const { runtime } = fixture({ panel: { init(api) {
    api.ui.registerPanel({ id: "card", title: "卡片", slot: "dashboard", mount() { return () => { cleaned++; }; } });
  } } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("panel", { capabilities: ["ui:panels"] })]);
  const unmount = runtime.mountPanel(runtime.panels[0], { replaceChildren() { removed++; } });
  await runtime.setEnabled("panel", false);
  unmount();
  assert.equal(cleaned, 1);
  assert.equal(removed, 1);
  assert.equal(runtime.panels.length, 0);
});

test("面板挂载错误不会传播到主程序", async (t) => {
  const { runtime } = fixture({ panel: { init(api) {
    api.ui.registerPanel({ id: "bad", title: "坏面板", slot: "settings", mount() { throw new Error("挂载失败"); } });
  } } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("panel", { capabilities: ["ui:panels"] })]);
  runtime.mountPanel(runtime.panels[0], { replaceChildren() {} });
  assert.equal(runtime.states[0].status, "error");
});

test("插件消息带发送者，停用后不再派发排队消息", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let api;
  const messages = [];
  const { runtime } = fixture({ sender: { init(value) { api = value; } }, receiver: { init(value) {
    value.events.on("extension:message", (message) => messages.push(message));
  } } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("sender"), manifest("receiver")]);
  api.events.publish("focus-ended", { minutes: 25 });
  t.mock.timers.tick(1);
  assert.deepEqual(messages[0], { extensionId: "sender", topic: "focus-ended", data: { minutes: 25 } });
  api.events.publish("late", null);
  await runtime.setEnabled("sender", false);
  t.mock.timers.tick(1);
  assert.equal(messages.length, 1);
});

test("世界事件忽略失效和无效数据，选择有效最强事件", async (t) => {
  const expiry = Date.now() + 60_000;
  const event = (intensity, expiresAt = expiry) => ({ type: "rain", intensity, label: "下雨", expiresAt });
  const { runtime } = fixture({ old: { getWorldEvent: () => event(1, 0) }, invalid: { getWorldEvent: () => event(NaN) }, mild: { getWorldEvent: () => event(0.2) }, strong: { getWorldEvent: () => event(0.8) } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("old"), manifest("invalid"), manifest("mild"), manifest("strong")]);
  assert.equal(runtime.getWorldEvent().intensity, 0.8);
  assert.equal(runtime.getWorldEvent(), runtime.getWorldEvent(), "未变化的事件不应反复触发动画");
  await runtime.setEnabled("strong", false);
  assert.equal(runtime.getWorldEvent().intensity, 0.2);
});

test("切换城市后丢弃旧响应，晴天清除天气但保留独立事件", async t => {
  const pending = [], timers = [];
  const signal = new AbortController();
  const saved = ["window","localStorage","fetch"].map(k => [k, Object.getOwnPropertyDescriptor(globalThis,k)]);
  t.after(() => {
    signal.abort();
    for (const [k,d] of saved) {
      if (d) Object.defineProperty(globalThis,k,d);
      else delete globalThis[k];
    }
  });
  const storage = memory();
  storage.setItem("world-invasion:city-config",JSON.stringify({city:"甲",lat:10,lon:10}));
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:storage});
  globalThis.window = new EventTarget();
  globalThis.fetch = async url => ({
    ok:true,
    json:async () => url.includes("open-meteo") ? new Promise(resolve=>pending.push(resolve)) : [],
  });
  const wait = () => new Promise(resolve=>setImmediate(resolve));
  await weather.init({ui:{registerPanel(){}}, signal:signal.signal, onCleanup:()=>()=>{}, invalidate(){},
    timers:{setInterval:fn=>timers.push(fn)}});
  await wait();
  window.dispatchEvent(new CustomEvent("world-invasion:set-city",{detail:{city:"乙",lat:12,lon:12}}));
  await wait();
  const respond = async (i,code) => {
    pending[i]({current:{weathercode:code,windspeed_10m:0}});
    await wait();
  };
  await respond(1,0);
  await respond(0,95);
  assert.equal(weather.getWorldEvent(),undefined);
  timers[0](); await wait(); await respond(2,95);
  assert.match(weather.getWorldEvent().label,/乙/);
  const simulated = {type:"solarFlare",intensity:1,expiresAt:Date.now()+60000,label:"test"};
  window.dispatchEvent(new CustomEvent("world-invasion:simulate",{detail:simulated}));
  timers[0](); await wait(); await respond(3,0);
  assert.equal(weather.getWorldEvent(),simulated);
  window.dispatchEvent(new CustomEvent("world-invasion:simulate"));
  assert.equal(weather.getWorldEvent(),undefined);
});

test("小字增强在浅蓝、深蓝上达到 7:1，中灰取可用的最大对比度", () => {
  for (const bg of [[160,188,211], [15,62,167], [119,119,119], [115,115,115]]) {
    const b = luminance(bg);
    const target = Math.min(7, Math.max((b+.05)/.05, 1.05/(b+.05)));
    for (const preferred of ["#bdbdbd", "#ffffff", "#1c1a17", "#386aa2"]) {
      const ink = luminance(hexToRgb(contrastingTextColor(preferred, bg)));
      assert.ok((Math.max(ink,b)+.05)/(Math.min(ink,b)+.05) >= target - 1e-6);
    }
  }
});

test("透明面板左侧窄深色区域仅影响重叠文字，跨界说明统一用色并增强边缘", () => {
  const samples = Array.from({length:32}, (_,i) =>
    [(i+.5)/32, .5, i < 6 ? [15,62,167] : [160,188,211]]);
  const style = (left,right) => localTextStyle(samples,{left,right,top:.49,bottom:.51},
    bg => contrastingTextColor("#bdbdbd",bg));
  assert.equal(style(.02,.12).crossing,false);
  assert.ok(luminance(hexToRgb(style(.02,.12).color)) > .7);
  assert.ok(luminance(hexToRgb(style(.22,.43).color)) < .04);
  assert.equal(style(.22,.43).crossing,false);
  assert.equal(style(.06,.97).crossing,true);
  assert.equal(style(1.1,1.2),null);
});

test("隐藏、局部缺样、阈值抖动和单格文字干扰不会重置颜色", () => {
  const filter = stableBackdrop();
  const grid = v => Array.from({length: 9}, (_,i) =>
    [((i%3)+.5)/32, (Math.floor(i/3)+.5)/24, [v,v,v]]);
  const first = filter(grid(114));
  assert.equal(filter(null),first);
  assert.equal(filter([]),first);
  assert.equal(filter(grid(123).slice(2)),first);
  const blink = grid(114);
  blink[4][2] = [230,230,230];
  assert.equal(filter(blink), first);
  assert.equal(filter(blink), first);
  const changed = filter(grid(190));
  assert.notEqual(changed,first);
  assert.equal(filter(grid(190)),changed);
});

test("静止桌面上连续的临界亮度抖动和整行短暂反色不会带动文字闪烁", () => {
  const sample = (base, row) => Array.from({ length: 768 }, (_, i) => {
    const v = Math.floor(i / 32) === 8 ? row : base;
    return [((i % 32) + .5) / 32, (Math.floor(i / 32) + .5) / 24, [v, v, v]];
  });
  const filter = stableBackdrop();
  const first = filter(sample(116, 116));
  for (const gray of [119, 120, 121, 116, 230, 116, 230, 116]) {
    assert.equal(filter(sample(116, gray)), first);
  }
  assert.equal(filter(sample(116, 190)), first);
  assert.equal(filter(sample(116, 190))[256][2][0], 190);
  assert.equal(filter(sample(220, 220))[0][2][0], 220);
});

test("多行编辑框覆盖超过百格时仍能识别混合背景", () => {
  const background = Array.from({length:768}, (_,i) => {
    const v = i % 32 < 14 ? 13 : 184;
    return [((i%32)+.5)/32, (Math.floor(i/32)+.5)/24, [v,v,v]];
  });
  const bounds = { left:.05, right:.95, top:.3, bottom:.8 };
  assert.ok(localTextStyle(background,bounds,bg=>contrastingTextColor("#32926b",bg)).crossing);
});

test("持续的跨阈值变化最终生效，交替噪声不改变颜色", () => {
  const filter = stableBackdrop();
  const grid = v => Array.from({ length: 9 }, (_,i) =>
    [((i%3)+.5)/32, (Math.floor(i/3)+.5)/24, [v,v,v]]);
  const start = filter(grid(114));
  for (let i=0; i<120; i++) assert.equal(filter(grid(i%2 ? 114 : 128)),start);
  assert.equal(filter(grid(128)),start);
  assert.equal(filter(grid(128))[0][2][0],128);
  assert.equal(filter(grid(114))[0][2][0],128);
  assert.equal(filter(grid(114))[0][2][0],114);
});

test("同一条待办跨越深浅背景时统一用色，并在明暗分界轻微移动时锁定", () => {
  const bounds = {left:0,right:1,top:0,bottom:1};
  const style = (count, previous) => localTextStyle(Array.from({length:32},(_,i) =>
    [(i+.5)/32,.5,i<count ? [25,25,25] : [220,220,220]]), bounds,
    bg => contrastingTextColor("#70cd82",bg), previous);
  const light = style(18);
  assert.equal(light.edge, "strong");
  assert.equal(style(15,light.color).color,light.color);
  const dark = style(9,light.color);
  assert.notEqual(dark.color,light.color);
  assert.equal(dark.edge, "none", "深色文字跨过背景边界也不加白边");
  assert.equal(style(17,dark.color).color,dark.color);
  assert.equal(style(32).edge,"none");
  assert.equal(style(0).edge,"none");
});

test("纹理背景使用柔和边缘，纯色背景不额外描边", () => {
  const bounds = {left:0,right:1,top:0,bottom:1};
  const palette = bg => contrastingTextColor("#32926b",bg);
  const sample = v => [.5,.5,[v,v,v]];
  assert.equal(localTextStyle([sample(28),sample(78)], bounds, palette).edge,"soft");
  assert.equal(localTextStyle([sample(235)], bounds, palette).edge,"none");
});

test("普通模式在浅色实底保留绿色色相，已清晰的选色不变", () => {
  const card = [230, 230, 224];
  const color = contrastingTextColor("#73cd82", card, 4.5);
  const rgb = hexToRgb(color);
  assert.ok(rgb[1] > rgb[0] && rgb[1] > rgb[2]);
  assert.ok((luminance(card) + 0.05) / (luminance(rgb) + 0.05) >= 4.5);
  assert.equal(contrastingTextColor("#275634", card, 4.5), "#275634");
  assert.notEqual(color, contrastingTextColor("#73cd82", card));
});

test("清单分组覆盖四个旧包，允许第三方声明分类并保留未知包", () => {
  const states = ["mcp", "typography", "lunar", "world-invasion", "extra", "other"]
    .map(id => ({ manifest: manifest(id, id === "extra" ? { category: "automation" } : {}) }));
  const grouped = groupExtensions(states);
  assert.deepEqual(grouped.map(g => [g.category, ...g.items.map(item => item.manifest.id)]), [
    ["calendar", "lunar", "other"], ["appearance", "typography", "world-invasion"], ["automation", "mcp", "extra"],
  ]);
  assert.deepEqual(groupExtensions([]), []);
});

test("背景和特效插槽独立授权，停用后清理挂载与订阅", async t => {
  let cleanups = 0, draws = 0;
  const { runtime } = fixture({ layers: { init(api) {
    assert.throws(() => api.ui.registerPanel({ slot: "settings" }), /ui:panels/);
    for (const slot of ["overlay", "background"]) {
      api.ui.registerPanel({ id: slot, slot, title: slot, mount() {
        const off = api.events.on("environment:changed", () => draws++);
        return () => { off(); cleanups++; };
      } });
    }
  } }, panel: { init(api) {
    assert.throws(() => api.ui.registerPanel({ slot: "overlay" }), /ui:layers/);
  } } });
  t.after(() => runtime.dispose());
  await runtime.start([manifest("layers", { capabilities: ["ui:layers"] }), manifest("panel", { capabilities: ["ui:panels"] })]);
  assert.ok(runtime.states.every(item => item.status === "active"));
  const unmount = runtime.panels.map(panel => runtime.mountPanel(panel, { replaceChildren() {} }));
  runtime.emit("environment:changed", {});
  await runtime.setEnabled("layers", false);
  unmount.forEach(off => off());
  runtime.emit("environment:changed", {});
  assert.deepEqual([cleanups, draws, runtime.panels.length], [2, 2, 0]);
});

test("农历节日背景默认关闭，开启后按日期匹配，班休权限不开放其他设置", async t => {
  const storage = memory();
  let api;
  const { runtime } = fixture({ lunar: { ...calendar, init(value) { api = value; calendar.init(value); } } }, storage);
  t.after(() => runtime.dispose());
  await runtime.start([manifest("lunar", { capabilities: ["calendar:badges", "ui:panels", "ui:layers"] })]);
  assert.throws(() => api.settings.get(), /settings:read/);
  await assert.rejects(api.settings.update({ pinMode: "desktop" }), /settings:write/);
  await assert.rejects(api.calendar.setBadgesVisible("yes"), /布尔值/);
  assert.equal(runtime.getDayAtmosphere(new Date(2026, 1, 17)), undefined);
  api.storage.set("scenes", true);
  await runtime.setEnabled("lunar", false);
  await runtime.setEnabled("lunar", true);
  for (const [month, day, kind] of [[1,1,"yuandanConfetti"], [2,16,"eveSnow"], [2,17,"springFu"],
    [3,3,"yuanxiaoSpark"], [4,5,"qingmingRain"], [6,19,"duanwuLeaf"], [8,19,"qixiStars"],
    [9,25,"midautumnMoon"], [10,1,"guoqingRibbon"], [10,18,"chongyangPetal"], [12,29,undefined]]) {
    assert.equal(runtime.getDayAtmosphere(new Date(2026, month - 1, day)), kind);
  }
});
