import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { LongTermTask } from "../lib/types";
import { ReminderChoice, ReminderDate } from "./ReminderChoice";
import { alarmJob, levels, tones, nextTime, two, when, type Reminder } from "../lib/reminders";
import "./reminders.css";

import { Bell } from "./Bell";
function after(minutes: number) {
  return Math.floor(Date.now()/60000)*60000 + minutes*60000;
}
function defaults(): Reminder {
  const at = after(10);
  const d = new Date(at);
  return { at, minute: d.getHours()*60+d.getMinutes(), days: [], enabled: true, fullscreen: true,
    level: "strong", sound: "clear", snooze: 10 };
}
const weekdays = [1,2,3,4,5,6,0];
export function ReminderEditor({ task, onClose, onSave }: {
  task: LongTermTask; onClose: () => void; onSave: (r?: Reminder) => void;
}) {
  useEffect(() => {
    if ("__TAURI_INTERNALS__" in window) void invoke("prepare_reminder").catch(console.warn);
  }, []);
  const [r, set] = useState(() => task.reminder ?? defaults());
  const [error, fail] = useState("");
  const [typing, type] = useState({ name: "", text: "" });
  const patch = (value: Partial<Reminder>) => { set({ ...r, ...value }); fail(""); };
  const change = (value: number) => {
    const minute = (value+1440)%1440;
    const at = new Date(r.at);
    at.setHours(Math.floor(minute/60),minute%60,0,0);
    patch({ minute, at: at.getTime() });
  };
  const quick = (n: number) => {
    const at = after(n);
    const d = new Date(at);
    patch({ at, days: [], minute: d.getHours()*60+d.getMinutes(), enabled: true });
  };
  const repeating = r.days.length > 0;
  const next = () => repeating ? nextTime(r.days,r.minute,Date.now()) : r.at;
  const save = () => {
    const at = next();
    if (r.enabled && at <= Date.now()) return fail("请选择未来的日期和时间");
    onSave({ ...r, at });
  };
  const field = (name: string, value: number, step: number, max: number) =>
    <div className="alarm-step">
      <button aria-label={"减少"+name} onClick={() => change(r.minute-step)}>−</button>
      <input aria-label={name} inputMode="numeric" maxLength={2}
        value={typing.name === name ? typing.text : two(value)}
        onFocus={e => e.target.select()} onBlur={()=>type({ name: "", text: "" })}
        onChange={e => {
          const text = e.target.value;
          if (/^\d{0,2}$/.test(text) && Number(text)<=max) {
            type({name,text});
            if (text) change(r.minute+(Number(text)-value)*step);
          }
        }}/><span>{name}</span>
      <button aria-label={"增加"+name} onClick={() => change(r.minute+step)}>+</button>
    </div>;
  return <section className="alarm-editor" aria-label="到点提醒">
    <header><button onClick={onClose}>取消</button><strong>到点提醒</strong><button className="primary" data-contrast-surface="" onClick={save}>保存</button></header>
    <div className="alarm-scroll">
      <div className="alarm-group">
      <div className="alarm-summary"><Bell/><strong>{task.title}</strong></div>
      <div className="alarm-line"><span>{r.enabled ? "下次 · "+when(next()) : "提醒已暂停"}</span>
        <label><input type="checkbox" checked={r.enabled} onChange={e=>patch({enabled:e.target.checked})}/>启用</label></div>
      <div className="alarm-line clock-fields">{field("时",Math.floor(r.minute/60),60,23)}{field("分",r.minute%60,1,59)}</div>
      <div className="alarm-days">
        <button data-contrast-surface={!repeating ? "" : undefined} aria-pressed={!repeating} onClick={() => patch({ days: [] })}>单次</button>
        {weekdays.map(d => <button key={d} data-contrast-surface={r.days.includes(d) ? "" : undefined} aria-pressed={r.days.includes(d)} onClick={() =>
          patch({ days: r.days.includes(d) ? r.days.filter(v=>v!==d) : [...r.days,d] })}>{"日一二三四五六"[d]}</button>)}
      </div>
      {!repeating && <ReminderDate at={r.at} onChange={date => {
        date.setHours(Math.floor(r.minute/60), r.minute%60, 0, 0);
        patch({ at: date.getTime() });
      }}/>}
      <div className="alarm-presets">{!repeating && [10,30,60].map(n=>
        <button key={n} onClick={()=>quick(n)}>{n===60?"1 小时后":n+" 分钟后"}</button>)}</div>
      <div className="alarm-presets">{[["工作日",[1,2,3,4,5]],["周末",[6,0]],["每天",weekdays]].map(([name,days])=>
        <button key={String(name)} onClick={()=>patch({days:days as number[]})}>{String(name)}</button>)}</div>
      </div>
      <div className="alarm-group">
      <div className="alarm-line"><span>提醒方式</span>
        <ReminderChoice label="提醒方式" options={levels} value={r.level} onChange={level => patch({level})}/>
      </div>
      <small>{{strong:"屏幕中央大窗，等待你处理",banner:"屏幕顶部横幅，等待你处理",light:"右下角小窗，15 秒后自动稍后提醒"}[r.level]}</small>
      <div className="alarm-line"><span>提醒声音</span>
        <button type="button" className="alarm-listen" aria-label="试听" title="试听" disabled={r.sound==="none"}
          onClick={()=>void invoke("preview_tone",{sound:r.sound}).catch(e=>fail(String(e)))}>
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5 13 8 4 13.5Z" fill="currentColor"/></svg>
        </button>
        <ReminderChoice label="提醒声音" options={tones} value={r.sound} onChange={sound => patch({sound})}/>
      </div>
      <div className="alarm-line"><span>稍后提醒</span>
        <ReminderChoice label="稍后提醒" options={Object.fromEntries([5,10,15,30,60].map(n=>[n,n+" 分钟"]))}
          value={String(r.snooze)} onChange={n=>patch({snooze:Number(n)})}/>
      </div>
      <label className="alarm-line">全屏时也提醒<input type="checkbox" checked={r.fullscreen} onChange={e=>patch({fullscreen:e.target.checked})}/></label>
      <small>蚕豆在托盘运行时有效，退出或休眠期间错过的提醒会在恢复后补发。</small>
      </div>
      <div className="alarm-line alarm-actions"><button onClick={()=>set(defaults())}>恢复默认</button>
        {task.reminder && <button onClick={()=>onSave()}>删除提醒</button>}
        <button onClick={()=>void invoke("preview_reminder",{job:alarmJob(task,{...r,at:next()})}).catch(e=>fail(String(e)))}>试发</button></div>
    </div>
    {error && <span role="alert">{error}</span>}
  </section>;
}
