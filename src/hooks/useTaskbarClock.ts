import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SmallBeanState } from "./useSmallBean";
import { listen } from "@tauri-apps/api/event";

export function useTaskbarClock(
  available: boolean,
  enabled: boolean,
  save: (enabled: boolean) => void,
  open: () => void,
  syncBean: (state: SmallBeanState) => void,
) {
  const callbacks = useRef({ open, save, enabled });
  callbacks.current = { open, save, enabled };
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!available) return;
    let active = true;
    const handlers = [
      listen("clock-open", () => { if (active) callbacks.current.open(); }),
    ];
    void Promise.all(handlers).then(async () => {
      if (active && callbacks.current.enabled) {
        await invoke("set_taskbar_clock", { enabled: true });
      }
    }).catch(cause => {
      if (active) {
        setError("无法启动任务栏时钟监听，请重试。");
        callbacks.current.save(false);
        console.error(cause);
      }
    }).finally(() => { if (active) setBusy(false); });
    return () => {
      active = false;
      handlers.forEach(handler => void handler.then(remove => remove()).catch(console.error));
    };
  }, [available]);

  const setEnabled = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const bean = await invoke<SmallBeanState>("set_taskbar_clock", { enabled: next });
      if (!next) syncBean(bean);
      save(next);
    } catch (cause) {
      setError("无法切换任务栏时钟，请重试。");
      console.error(cause);
    } finally {
      setBusy(false);
    }
  };

  return available ? { enabled, busy, error, setEnabled } : undefined;
}
