import type { LongTermTask } from "./types";

export const tones = { clear: "清脆", soft: "轻柔", drop: "水滴", bell: "钟声", none: "无声音" };
export const levels = { light: "轻提醒", banner: "横幅", strong: "强提醒" };
export type Reminder = {
  at: number;
  minute: number;
  days: number[];
  enabled: boolean;
  fullscreen: boolean;
  level: keyof typeof levels;
  sound: keyof typeof tones;
  snooze: number;
};
export type Job = Pick<Reminder, "at" | "fullscreen" | "level" | "sound" | "snooze"> &
  { id: string; title: string; repeat: boolean };

export function validReminder(value: unknown): value is Reminder {
  const r = value as Reminder;
  return !!r && Number.isSafeInteger(r.at) && r.at > 0 && r.at < 8640000000000000 &&
    Number.isInteger(r.minute) && r.minute >= 0 && r.minute < 1440 &&
    Array.isArray(r.days) && r.days.length <= 7 && r.days.every(d => Number.isInteger(d) && d >= 0 && d < 7) &&
    typeof r.enabled === "boolean" && typeof r.fullscreen === "boolean" &&
    Object.keys(levels).includes(r.level) && Object.keys(tones).includes(r.sound) &&
    [5,10,15,30,60].includes(r.snooze);
}

export function nextTime(days: number[], minute: number, after: number) {
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(after);
    date.setDate(date.getDate() + offset);
    date.setHours(Math.floor(minute/60), minute%60, 0, 0);
    if (days.includes(date.getDay()) && date.getTime() > after) return date.getTime();
  }
  return 0;
}

export function alarmJob(task: LongTermTask, r: Reminder): Job {
  const { at, fullscreen, sound, snooze, level } = r;
  return { id: task.id, title: task.title, at, fullscreen, sound, snooze, level, repeat: !!r.days.length };
}

export function resolveAlarm(task: LongTermTask, at: number, action: string, now: number): LongTermTask {
  const r = task.reminder;
  if (!r?.enabled || r.at !== at || task.done || task.archived) return task;
  if (action === "later") return { ...task, reminder: { ...r, at: now + r.snooze * 60000 } };
  if (r.days.length) return { ...task, reminder: { ...r, at: nextTime(r.days, r.minute, Math.max(now, at)) } };
  return { ...task, done: action === "done", reminder: undefined };
}

export const two = (n: number) => String(n).padStart(2,"0");
export function timeLabel(timestamp: number) {
  const d = new Date(timestamp);
  return two(d.getHours()) + ":" + two(d.getMinutes());
}
export function when(at: number) {
  const d = new Date(at);
  const day = d.toDateString() === new Date().toDateString() ? "今天" : (d.getMonth()+1)+"月"+d.getDate()+"日";
  return day + " " + timeLabel(at);
}
