import { useEffect, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { type Job, when } from "./lib/reminders";
import { Bell } from "./components/Bell";
import "./components/reminders.css";

type Payload = [Job, boolean, number];
function ReminderHost() {
  const [payload, setPayload] = useState<Payload | null>(null);
  useEffect(() => {
    let revision = 0;
    const refresh = async () => {
      const current = ++revision;
      const next = await invoke<Payload | null>("read_reminder");
      if (current === revision) setPayload(next);
    };
    window.addEventListener("refresh-reminder", refresh);
    void refresh();
    return () => {
      revision++;
      window.removeEventListener("refresh-reminder", refresh);
    };
  }, []);
  return payload && <ReminderPopup key={payload[2]} data={payload} />;
}

function ReminderPopup({ data }: { data: Payload }) {
  const [job, preview, serial] = data;
  const [error, fail] = useState(false);
  const resolve = (action: string) => void invoke("resolve_reminder", { action, serial }).catch(()=>fail(true));
  useLayoutEffect(() => {
    void invoke("reminder_ready", { serial }).catch(()=>fail(true));
  }, [serial]);
  useEffect(() => {
    if (job.level !== "light") return;
    const timer = setTimeout(()=>resolve("later"),15000);
    return ()=>clearTimeout(timer);
  }, [serial, job.level]);
  return <main className={"alarm-popup "+job.level} role="alertdialog" aria-label="到点提醒">
    <header><Bell/><span>{preview?"试发 · ":""}{when(job.at)} · {job.repeat?"重复提醒":"单次提醒"}</span>
      <button aria-label="跳过本次" title="跳过本次" onClick={()=>resolve("skip")}>×</button></header>
    <strong>{job.title}</strong>
    {error && <span>操作失败，请重试</span>}
    <footer><button onClick={()=>resolve("later")}>{job.snooze} 分钟后提醒</button>
      <button onClick={()=>resolve("done")}>{job.repeat?"完成本次":"完成待办"}</button></footer>
  </main>;
}

createRoot(document.getElementById("root")!).render(<ReminderHost />);
