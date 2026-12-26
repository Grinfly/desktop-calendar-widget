import { useEffect, useState } from "react";
import { stableBackdrop, type BackdropSample } from "../lib/textContrast";
import { sampleDesktopBackdrop } from "../lib/windowTheme";

export function useDesktopBackdrop(enabled: boolean) {
  const [backdrop, setBackdrop] = useState<readonly BackdropSample[] | null>(null);

  useEffect(() => {
    if (!enabled) {
      setBackdrop(null);
      return;
    }
    const stabilize = stableBackdrop();
    let cancelled = false;
    let pending = false;
    let frame = 0;
    let retry = 0;
    const sample = async () => {
      if (pending || cancelled || document.visibilityState !== "visible") return;
      pending = true;
      try {
        const next = await sampleDesktopBackdrop();
        if (!cancelled && next?.length) setBackdrop(stabilize(next));
      } finally {
        pending = false;
      }
    };

    // WebView2 may keep reporting "visible" between tray popups. Refresh on
    // focus as well, after the native window has reached its final position.
    const refresh = () => {
      cancelAnimationFrame(frame);
      clearTimeout(retry);
      frame = requestAnimationFrame(() => void sample());
      retry = window.setTimeout(sample, 100);
    };
    refresh();
    const interval = window.setInterval(sample, 550);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("resize", refresh);
    window.addEventListener("cando-clock-open", refresh);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      clearTimeout(retry);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("resize", refresh);
      window.removeEventListener("cando-clock-open", refresh);
    };
  }, [enabled]);

  return enabled ? backdrop : null;
}
