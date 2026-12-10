import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

const liftOff = "cubic-bezier(0.2, 0.6, 0.35, 1)";
const fall = "cubic-bezier(0.55, 0, 0.85, 0.45)";
const rebound: Keyframe[] = [
  { offset: 0.07, transform: "translateY(1px) scale(1.06, 0.94)", easing: liftOff },
  { offset: 0.28, transform: "translateY(-27px) scale(0.99, 0.98)", easing: fall },
  { offset: 0.49, transform: "translateY(0.7px) scale(1.04, 0.96)", easing: liftOff },
  { offset: 0.63, transform: "translateY(-14px)", easing: fall },
  { offset: 0.77, transform: "translateY(0.35px) scale(1.02, 0.98)", easing: liftOff },
  { offset: 0.85, transform: "translateY(-5px)", easing: fall },
  { offset: 0.93, transform: "translateY(0.15px)", easing: "ease-out" },
  { offset: 1, transform: "none" },
];

export function SmallBeanButton({ disabled, error, onOpen }: {
  disabled: boolean;
  error: string | null;
  onOpen: () => void;
}) {
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const faceRef = useRef<HTMLSpanElement>(null);
  const sparksRef = useRef<HTMLSpanElement>(null);
  const label = "打开今日待办";

  useEffect(() => {
    const face = faceRef.current;
    const sparks = sparksRef.current;
    if (!face || !sparks) return;

    let mounted = true;
    let unlisten: (() => void) | undefined;
    let bounce: Animation | undefined;
    let scatter: Animation | undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    void listen("small-bean-locate", () => {
      if (!mounted) return;
      const faceTransform = getComputedStyle(face).transform;
      const { opacity, transform: sparksTransform } = getComputedStyle(sparks);
      bounce?.cancel();
      scatter?.cancel();

      if (reducedMotion.matches) {
        scatter = sparks.animate([
          { opacity: 1, offset: 0 },
          { opacity: 1, offset: 0.65 },
          { opacity: 0, offset: 1 },
        ], 1100);
        return;
      }

      bounce = face.animate([{ offset: 0, transform: faceTransform, easing: "ease-in-out" }, ...rebound], 1400);
      scatter = sparks.animate([
        { offset: 0, opacity, transform: opacity === "0" ? "scale(0.58)" : sparksTransform },
        { offset: 0.56, opacity: 1 },
        { offset: 1, opacity: 0, transform: "scale(1)" },
      ], { duration: 1000, easing: "cubic-bezier(0.16, 0.8, 0.35, 1)" });
    }).then((stop) => {
      if (mounted) unlisten = stop;
      else stop();
    }).catch((cause) => console.error("监听小蚕豆定位失败", cause));
    return () => {
      mounted = false;
      unlisten?.();
      bounce?.cancel();
      scatter?.cancel();
    };
  }, []);

  return (
    <main className="small-bean">
      <span ref={sparksRef} className="small-bean-sparks" aria-hidden="true" />
      <button
        type="button"
        aria-label={label}
        title={error ?? label}
        disabled={disabled}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          dragged.current = false;
          gesture.current = { id: event.pointerId, x: event.screenX, y: event.screenY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = gesture.current;
          if (start?.id !== event.pointerId || !(event.buttons & 1)) return;
          if (Math.hypot(event.screenX - start.x, event.screenY - start.y) < 5) return;
          dragged.current = true;
          gesture.current = null;
          event.currentTarget.releasePointerCapture(event.pointerId);
          void getCurrentWindow().startDragging().catch((cause) => console.error("拖动小蚕豆失败", cause));
        }}
        onLostPointerCapture={() => { gesture.current = null; }}
        onClick={(event) => {
          if (event.detail === 0 || !dragged.current) onOpen();
        }}
      >
        <span ref={faceRef} className="small-bean-face">
          <img src="/favicon.png" alt="" draggable={false} />
        </span>
      </button>
    </main>
  );
}
