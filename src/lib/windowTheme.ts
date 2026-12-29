import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { WidgetAppearance } from "../extensions/types";
import {
  backdropForRegion, classifyBackdrop, contrastingTextColor, readableDefaultColor, textEdgeColor,
  type BackdropSample, type Rgb,
} from "./textContrast";
import { applySpatialContrast } from "./spatialContrast";
import type { PinMode } from "./types";

export interface WallpaperTheme {
  bgRgb: string;
  wallpaperRgb: Rgb;
  accent: string;
  muted: string;
  subLabel: string;
  border: string;
}

const TEXT_THEME_VARS = ["--accent", "--wallpaper-muted", "--wallpaper-sub-label", "--border"] as const;

export function applyBackgroundOpacityCss(opacity: number) {
  const alpha = Math.min(100, Math.max(0, opacity)) / 100;
  const root = document.documentElement;
  root.style.setProperty("--bg-alpha", String(alpha));
  root.toggleAttribute("data-low-opacity", alpha <= 0.5);
}

function applyTextColor(color: string | null, autoContrast: boolean) {
  const root = document.documentElement;
  root.toggleAttribute("data-custom-text", color !== null);
  if (color === null) {
    root.style.removeProperty("--custom-text");
    root.style.removeProperty("--text-edge");
    return;
  }

  root.style.setProperty("--custom-text", color);
  // Manual text colors must not switch the input and menu surfaces to dark mode.
  if (autoContrast) root.style.setProperty("--text-edge", textEdgeColor(color));
  else root.style.removeProperty("--text-edge");
}

export function readWidgetContrastLayout() {
  const widget = document.querySelector(".widget-card");
  const card = widget?.getBoundingClientRect();
  if (!widget || !card || card.height === 0) return { paint: "", headerEnd: 0, footerStart: 1 };
  const fraction = (y: number) => Math.max(0, Math.min(1, (y - card.top) / card.height));
  const header = widget.querySelector(".title-bar")?.getBoundingClientRect();
  const footers = Array.from(widget.querySelectorAll(".task-footer, .extension-slot-dashboard"));
  return {
    paint: getComputedStyle(widget).backgroundColor,
    headerEnd: fraction(header?.bottom ?? card.top),
    footerStart: Math.min(1, ...footers.map((footer) => fraction(footer.getBoundingClientRect().top))),
  };
}

const FONT_STACKS = {
  default: "",
  sans: '"Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"SimSun", "Noto Serif SC", serif',
  kai: '"KaiTi", "STKaiti", "Noto Serif SC", serif',
  mono: '"Cascadia Mono", "Consolas", "Microsoft YaHei", monospace',
} satisfies Record<WidgetAppearance["font"], string>;

export function applyWidgetAppearance(
  appearance: Readonly<WidgetAppearance> | undefined,
  opacity = 100,
  wallpaper: WallpaperTheme | null = null,
  backdrop: readonly BackdropSample[] | null = null,
  defaultContrast = false,
  photoBackdrop = false,
) {
  let color = appearance?.color ?? null;
  const root = document.documentElement;
  const autoContrast = defaultContrast || appearance?.autoContrast === true;
  let spatial: Parameters<typeof applySpatialContrast>[0];
  if (autoContrast) {
    const { paint, headerEnd, footerStart } = readWidgetContrastLayout();
    const painted = paint.match(/[\d.]+/g)?.map(Number);
    const [r, g, b, a] = painted ?? [247, 243, 236, opacity / 100];
    const card: Rgb = [r, g, b];
    const preferred = color ?? "#1c1a17";
    const textColor = defaultContrast
      ? readableDefaultColor
      : (background: Rgb) => contrastingTextColor(preferred, background);
    const fallback = backdrop?.map(([, , rgb]) => rgb) ?? (wallpaper ? [wallpaper.wallpaperRgb] : []);
    if (backdrop && (opacity < 100 || photoBackdrop)) spatial = { samples: backdrop, textColor, paletteKey: defaultContrast ? "default" : preferred };
    const palette = (top: number, bottom: number) => {
      const samples = backdropForRegion(backdrop ?? [], top, bottom);
      const result = classifyBackdrop(samples.length > 0 ? samples : fallback, card, backdrop?.length && (opacity < 100 || photoBackdrop) ? 0 : a ?? 1);
      return textColor(result.background);
    };
    color = palette(headerEnd, footerStart);
    for (const [region, result] of [
      ["header", palette(0, headerEnd)],
      ["footer", palette(footerStart, 1)],
    ] as const) {
      const edge = textEdgeColor(result);
      root.style.setProperty(`--${region}-contrast-color`, result);
      root.style.setProperty(`--${region}-contrast-edge`, edge);
    }
  }
  if (!autoContrast && color && opacity === 100) {
    // Only correct low-contrast ink on a known solid card. Keep the saved swatch intact.
    const paint = readWidgetContrastLayout().paint.match(/[\d.]+/g)?.map(Number);
    if (paint && paint.length >= 3 && (paint[3] ?? 1) === 1) {
      color = contrastingTextColor(color, [paint[0], paint[1], paint[2]], 4.5);
    }
  }
  root.toggleAttribute("data-auto-contrast", autoContrast);
  applyTextColor(color, autoContrast);
  const style = root.style;
  const font = FONT_STACKS[appearance?.font ?? "default"];
  if (font) style.setProperty("--custom-font", font);
  else style.removeProperty("--custom-font");
  if (appearance?.style.includes("bold")) style.setProperty("--custom-weight", "700");
  else style.removeProperty("--custom-weight");
  if (appearance?.style.includes("italic")) style.setProperty("--custom-font-style", "italic");
  else style.removeProperty("--custom-font-style");
  applySpatialContrast(spatial);
}

export function applyWallpaperThemeCss(theme: WallpaperTheme | null, includeText: boolean) {
  const root = document.documentElement.style;
  if (theme) root.setProperty("--bg-rgb", theme.bgRgb);
  else root.removeProperty("--bg-rgb");
  if (theme && includeText) {
    root.setProperty("--accent", theme.accent);
    root.setProperty("--wallpaper-muted", theme.muted);
    root.setProperty("--wallpaper-sub-label", theme.subLabel);
    root.setProperty("--border", theme.border);
    return;
  }
  for (const name of TEXT_THEME_VARS) {
    root.removeProperty(name);
  }
}

export async function wallpaperSourceRevision(): Promise<number> {
  try {
    return await invoke<number>("wallpaper_source_revision");
  } catch {
    return 0;
  }
}

export async function sampleWallpaperTheme(): Promise<WallpaperTheme | null> {
  try {
    return await invoke<WallpaperTheme | null>("sample_wallpaper_theme");
  } catch {
    return null;
  }
}

// Match the native 32 × 24 tiles, each with 3 × 5 sample points. Send
// occupancy bits only, never text, images or input values.
export function foregroundMask() {
  const mask = new Array<number>(32 * 24).fill(0);
  const card = document.querySelector(".widget-card");
  if (!card || !innerWidth || !innerHeight) return mask;
  const cover = (rect: DOMRect) => {
    if (!rect.width || !rect.height) return;
    const left = Math.max(0, Math.ceil((rect.left - 1) * 96 / innerWidth - .5));
    const top = Math.max(0, Math.ceil((rect.top - 1) * 120 / innerHeight - .5));
    const right = Math.min(96, (rect.right + 1) * 96 / innerWidth - .5);
    const bottom = Math.min(120, (rect.bottom + 1) * 120 / innerHeight - .5);
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        mask[Math.floor(y / 5) * 32 + Math.floor(x / 3)] |= 1 << ((y % 5) * 3 + x % 3);
      }
    }
  };
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim() || node.parentElement?.closest("style,script,textarea,select")) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) cover(rect);
  }
  for (const control of card.querySelectorAll("input,select,svg,.task-add-button")) {
    cover(control.getBoundingClientRect());
  }
  return mask;
}

export async function sampleDesktopBackdrop(): Promise<readonly BackdropSample[] | null> {
  try {
    return await invoke<readonly BackdropSample[] | null>("sample_desktop_backdrop", { mask: foregroundMask() });
  } catch {
    return null;
  }
}

export async function applyBackgroundOpacity(opacity: number) {
  applyBackgroundOpacityCss(opacity);

  try {
    const window = getCurrentWindow();
    // On Windows 8+, a non-zero alpha is ignored and paints an opaque
    // rectangle — that shows as sharp tips outside CSS border-radius.
    // Keep the clear color fully transparent; card opacity is CSS-only.
    await window.setBackgroundColor({
      red: 0,
      green: 0,
      blue: 0,
      alpha: 0,
    });
  } catch (error) {
    console.error("同步窗口背景透明度失败", error);
  }
}

export async function setPinMode(mode: PinMode): Promise<void> {
  await invoke("set_pin_mode", { mode });
}
