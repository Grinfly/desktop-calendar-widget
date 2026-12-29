import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const bundle = await build({
  stdin: { contents: 'export * from "./src/lib/reminders";export * from "./src/lib/taskBackup";export * from "./src/lib/taskTimes";',
    resolveDir: fileURLToPath(new URL("../", import.meta.url)) },
  format:"esm", bundle:true, platform:"node", write:false,
});
const {nextTime,resolveAlarm,parseTaskBackup,newTask,editTask} = await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const monday = new Date(2026,11,28,9,0).getTime();
const reminder = {enabled:true, at:monday, minute:540, days:[1,3], snooze:10, level:"strong", sound:"soft", fullscreen:false};
const task = {id:"t",title:"喝水",note:"",done:false,reminder};
test("每周重复跳过已到时间，跨年按本地时间计算",()=>{
  assert.equal(nextTime([1],540,monday),new Date(2027,0,4,9).getTime());
  assert.equal(nextTime([1],540,monday-1),monday);
});
test("推迟后不改变原定时刻，完成本次保留下次提醒",()=>{
  const later = resolveAlarm(task,monday,"later",monday);
  assert.equal(later.reminder.at,monday+600000);
  const done = resolveAlarm(later,later.reminder.at,"done",later.reminder.at);
  assert.equal(done.done,false);
  assert.equal(done.reminder.at,new Date(2026,11,30,9).getTime());
  assert.equal(resolveAlarm(done,monday,"skip",monday),done);
});
test("单次完成、跳过和已归档任务互不混淆",()=>{
  const once = {...task,reminder:{...reminder,days:[]}};
  assert.equal(resolveAlarm(once,monday,"done",monday).done,true);
  assert.equal(resolveAlarm(once,monday,"skip",monday).done,false);
  assert.equal(resolveAlarm(once,monday,"skip",monday).reminder,undefined);
  const archived = {...task,archived:true};
  assert.equal(resolveAlarm(archived,monday,"done",monday),archived);
});
test("备份往返保留提醒，拒绝无效星期和时间",()=>{
  const backup = r => JSON.stringify({version:1,tasks:{},longTermTasks:[{...task,reminder:r}]});
  assert.deepEqual(parseTaskBackup(backup(reminder)).longTermTasks[0].reminder,reminder);
  assert.throws(()=>parseTaskBackup(backup({...reminder,days:[8]})));
  assert.throws(()=>parseTaskBackup(backup({...reminder,at:-1})));
});

test("旧待办不补历史时间，复制和备份分别重建与保留时间", () => {
  const a = "2026-12-01T01:00:00.000Z", b = "2026-12-02T01:00:00.000Z";
  const edited = editTask(task, { note: "记得带水" }, a);
  assert.equal(edited.createdAt, undefined);
  assert.equal(edited.updatedAt, a);
  const finished = editTask(newTask(task, a), { done: true, archived: true, note: "完成" }, b);
  const backup = parseTaskBackup(JSON.stringify({
    version: 1, tasks: { "2026-12-02": [finished] }, longTermTasks: [finished],
  }));
  assert.equal(backup.tasks["2026-12-02"][0].archivedAt, undefined);
  for (const key of ["createdAt", "updatedAt", "completedAt", "archivedAt"]) {
    assert.equal(backup.longTermTasks[0][key], key === "createdAt" ? a : b);
  }
  const copy = newTask({ ...finished, id: "copy", done: false, archived: false }, b);
  assert.equal(copy.createdAt, b);
  assert.equal(copy.updatedAt, undefined);
  assert.equal(copy.completedAt, undefined);
  assert.equal(copy.archivedAt, undefined);
});
