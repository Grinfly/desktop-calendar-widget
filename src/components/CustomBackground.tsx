import { createContext, useContext, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { useTasks } from "../hooks/useTasks";
import type { BackdropSample } from "../lib/textContrast";

export function useCustomBackground(tasks: ReturnType<typeof useTasks>) {
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const strength = tasks.data.settings.backgroundStrength ?? 45;
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let active = true;
    invoke<string | null>("load_background")
      .then(result => { if (active) setSrc(result); })
      .catch(reason => { if (active) setError(String(reason)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function change(clear: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      if (clear) {
        await invoke("clear_background");
        setSrc(null);
      } else {
        const result = await invoke<string | null>("pick_background");
        if (!result) return;
        setSrc(result);
      }
      setError("");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return { src, strength, busy, error, change,
    setStrength: (backgroundStrength: number) => tasks.updateSettings({ backgroundStrength }) };
}

export const BackgroundContext = createContext<ReturnType<typeof useCustomBackground> | null>(null);
export const useBackground = () => useContext(BackgroundContext);

export function BackgroundSettings({ opacity }: { opacity: number }) {
  const bg = useBackground();
  if (!bg) return null;
  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3 className="settings-label">自定义背景</h3>
        <div className="settings-toggle-row">
          <button type="button" className="settings-action-button" disabled={bg.busy}
            onClick={() => void bg.change(false)}>{bg.src ? "更换图片" : "选择图片…"}</button>
          {(bg.src || bg.error) && <button type="button" className="settings-action-button"
            disabled={bg.busy} onClick={() => void bg.change(true)}>恢复默认</button>}
        </div>
      </div>
      {bg.src && <>
        <div className="settings-slider-row">
          <input className="settings-slider" type="range" aria-label="图片浓度" min={1} max={100}
            value={bg.strength} onChange={e => bg.setStrength(Number(e.target.value))} />
          <span className="settings-value">图片浓度 {bg.strength}%</span>
        </div>
        {opacity === 0 && <p className="settings-hint">背景完全透明，请调高下方的背景不透明度以显示图片。</p>}
      </>}
      {bg.error && <p className="settings-error" role="status">{bg.error}</p>}
    </div>
  );
}

// Sample the same centered crop as object-fit: cover without capturing the desktop.
export function photoSampler() {
  let previous: { img: HTMLImageElement; key: string; samples: BackdropSample[] } | undefined;
  return () => {
    const img = document.querySelector<HTMLImageElement>(".custom-wall img");
    if (!img?.naturalWidth || !img.clientWidth || !img.clientHeight) return null;
    const fill = getComputedStyle(img.parentElement!).backgroundColor;
    const key = [img.clientWidth, img.clientHeight, fill, img.style.opacity].join("/");
    if (previous?.img === img && previous.key === key) return previous.samples;
    const canvas = document.createElement("canvas");
    const w = canvas.width = 24;
    const h = canvas.height = 24;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const scale = Math.max(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
    const sw = img.clientWidth / scale, sh = img.clientHeight / scale;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = Number(img.style.opacity);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const samples: BackdropSample[] = [];
    for (let i = 0; i < w * h; i++) {
      const j = i * 4;
      samples.push([((i % w) + .5) / w, (Math.floor(i / w) + .5) / h, [pixels[j], pixels[j+1], pixels[j+2]]]);
    }
    previous = { img, key, samples };
    return samples;
  };
}
