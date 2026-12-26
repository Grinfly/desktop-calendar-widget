import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Tooltip } from "./Tooltip";

export function StartupSetting() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (busy) return;
      void invoke<boolean>("startup_setting", { enabled: null }).then(value => {
        if (active) { setEnabled(value); setError(""); }
      }).catch(reason => {
        if (active) { setEnabled(null); setError(String(reason)); }
      });
    };
    if (enabled === null) refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [busy, enabled]);

  const change = async (next: boolean) => {
    setBusy(true);
    try {
      const actual = await invoke<boolean>("startup_setting", { enabled: next });
      setEnabled(actual);
      setError(actual === next ? "" : "开机自启设置未生效，请重试。");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return <>
    <div className="settings-clock-row">
      <label className="settings-toggle">
        <input type="checkbox" checked={enabled === true} disabled={busy || enabled === null}
          onChange={event => void change(event.target.checked)} />
        开机自启
      </label>
      <Tooltip wrap showOnClick content="登录当前 Windows 账号后自动启动蚕豆，沿用当前显示模式。若已在任务管理器中禁用，请在启动应用中重新启用。">
        <button type="button" className="settings-ext-info" aria-label="查看开机自启说明">?</button>
      </Tooltip>
    </div>
    {error && <p className="settings-error" role="status">{error}</p>}
  </>;
}
