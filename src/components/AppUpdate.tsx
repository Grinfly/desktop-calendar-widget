import { useCallback, useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { APP_VERSION } from "../lib/version";
import { invoke } from "@tauri-apps/api/core";
import { installRelease, releaseStatus, type Progress } from "../lib/appUpdate";
import "./AppUpdate.css";

const skipped = "cando.deferredVersion";

export function useAppUpdate(enabled: boolean, flush: () => Promise<void>) {
  const pending = useRef<Update | null>(null);
  const busy = useRef(false);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState("");
  const [offer, setOffer] = useState<Update | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState("");

  const inspect = useCallback(async (manual: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    setStatus("");
    setError("");
    try {
      const result = await check({ timeout: 15000 });
      const old = pending.current;
      pending.current = result;
      if (old) void old.close().catch(console.warn);
      if (!result) {
        setStatus("已是最新版本");
        return;
      }
      setStatus("可更新至 v" + result.version);
      if (manual || localStorage.getItem(skipped) !== result.version) setOffer(result);
    } catch (cause) {
      console.warn("更新检查失败", cause);
      try {
        const [tag, hasManifest] = await invoke<[string, boolean]>("latest_release_info");
        setStatus(releaseStatus(APP_VERSION, tag, hasManifest));
      } catch {
        setStatus("无法检查更新，请检查 GitHub 连接后重试。");
      }
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => void inspect(false), 2500);
    return () => {
      window.clearTimeout(timer);
      void pending.current?.close().catch(console.warn);
      pending.current = null;
    };
  }, [enabled, inspect]);

  function later() {
    if (busy.current || !offer) return;
    localStorage.setItem(skipped, offer.version);
    setOffer(null);
    setError("");
  }

  async function install() {
    if (!offer || busy.current) return;
    busy.current = true;
    setError("");
    try {
      await installRelease(offer, flush, setProgress);
    } catch (cause) {
      console.warn("更新未完成", cause);
      setError(cause instanceof Error ? cause.message : "更新失败，请稍后重试。");
      setProgress(null);
      busy.current = false;
    }
  }

  const settings = enabled && (
    <section className="settings-section">
      <div className="settings-section-header">
        <span className="settings-label">蚕豆 v{APP_VERSION}</span>
        <button className="settings-action-button" disabled={checking || !!progress}
          onClick={() => void inspect(true)}>{checking ? "检查中…" : "检查更新"}</button>
      </div>
      <p className="settings-hint" role="status">{status || "启动时自动检查 GitHub 正式版"}</p>
    </section>
  );
  const dialog = offer && (
    <UpdateDialog offer={offer} later={later} install={install} progress={progress} error={error} />
  );
  return { settings, dialog };
}

function UpdateDialog({ offer, later, install, progress, error }: {
  offer: Update; later: () => void; install: () => void; progress: Progress | null; error: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="app-update" ref={ref} aria-labelledby="update-title"
      onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); later(); }}>
      <h2 id="update-title">发现新版本</h2>
      <div className="update-versions">v{offer.currentVersion} → v{offer.version}</div>
      <p className="update-notes">{offer.body?.trim() || "此版本未提供更新说明。"}</p>
      {progress ? <div role="status">
        <progress max={100} value={progress.percent} />
        <span>{progress.label}</span>
      </div> : <>
        {error ? <p role="alert" className="settings-error">{error}</p>
          : <p className="update-caption">更新前会保存待办，安装后自动重启蚕豆。</p>}
        <div className="confirm-actions">
          <button className="confirm-btn cancel" onClick={later}>暂不更新</button>
          <button className="confirm-btn danger" onClick={install}>{error ? "重试" : "立即更新"}</button>
        </div>
      </>}
    </dialog>
  );
}
