import { INK_WIDTH, INK_HEIGHT, inkMap, localTextStyle, textEdgeColor, type BackdropSample, type Rgb } from "./textContrast";

interface SpatialContrast {
  paletteKey: string;
  samples: readonly BackdropSample[];
  textColor: (background: Rgb) => string;
}

const PROPERTIES = ["--spatial-color", "--spatial-edge", "--ink-origin"] as const;
const CONTROLS = "button, input, select, textarea, .settings-select-wrap";
const SOLID_CONTROLS = "dialog, [data-contrast-surface], .task-add-button, .confirm-btn.danger, .picker-month-cell.active, .day-badge-label";

function textBounds(element: HTMLElement, range: Range) {
  if (element.matches(".editor-ink")) return element.parentElement!.getBoundingClientRect();
  if (element.matches("textarea")) return element.getBoundingClientRect();
  const nodes = Array.from(element.childNodes).filter(node =>
    node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
  if (!nodes.length) return element.matches(CONTROLS) ? element.getBoundingClientRect() : null;
  range.setStartBefore(nodes[0]);
  range.setEndAfter(nodes[nodes.length - 1]);
  return range.getBoundingClientRect();
}

const masks = new WeakMap<readonly BackdropSample[], { paletteKey: string; mask: string }>();
function foregroundMask({ samples, textColor, paletteKey }: SpatialContrast) {
  const cached = masks.get(samples);
  if (cached?.paletteKey === paletteKey) return cached.mask;
  const canvas = document.createElement("canvas");
  canvas.width = INK_WIDTH;
  canvas.height = INK_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.putImageData(new ImageData(inkMap(samples, textColor), INK_WIDTH, INK_HEIGHT), 0, 0);
  const mask = "url(" + canvas.toDataURL() + ")";
  masks.set(samples, { paletteKey, mask });
  return mask;
}

export function applySpatialContrast(contrast?: SpatialContrast) {
  const widget = document.querySelector(".widget-card");
  if (!widget) return;
  const previous = new Set(widget.querySelectorAll<HTMLElement>("[data-spatial-contrast]"));
  let mask: string | null = null;
  if (contrast?.samples.length) {
    const { samples, textColor } = contrast;
    const rect = widget.getBoundingClientRect();
    const range = document.createRange();
    const planned: { element: HTMLElement; color: string; origin: string }[] = [];
    for (const element of widget.querySelectorAll<HTMLElement>(
      `${CONTROLS}, label, span, p, small, strong, div, li, h2, h3`,
    )) {
      if (element.closest(SOLID_CONTROLS)) continue;
      const b = textBounds(element, range);
      if (!b || !b.width || !b.height || !rect.width || !rect.height) continue;
      const style = localTextStyle(samples, {
        left: (b.left - rect.left) / rect.width, right: (b.right - rect.left) / rect.width,
        top: (b.top - rect.top) / rect.height, bottom: (b.bottom - rect.top) / rect.height,
      }, textColor);
      if (!style) continue;
      let origin = "";
      // Native single-line text fields clip the map to their visible glyphs.
      // Textareas use a separate scrolling layer in WebView2 and cannot do this.
      const canBlend = element.matches("input.task-add-input, input.task-edit-input, input.task-detail-input") ||
        !element.matches("input, textarea, select");
      if (style.crossing && canBlend &&
          !element.querySelector("svg, img, button, [contenteditable]")) {
        const box = element.getBoundingClientRect();
        mask ??= foregroundMask(contrast);
        if (mask) origin = (rect.left - box.left) + "px " + (rect.top - box.top) + "px";
      }
      planned.push({ element, color: style.color, origin });
    }
    // Read all rectangles first so writing the palette does not force reflow per word.
    if (mask && widget instanceof HTMLElement) {
      widget.style.setProperty("--ink-map", mask);
      widget.style.setProperty("--ink-size", rect.width + "px " + rect.height + "px");
    }
    for (const { element, color, origin } of planned) {
      previous.delete(element);
      const key = color + origin;
      if (element.dataset.spatialContrast === key) continue;
      const edge = textEdgeColor(color);
      element.dataset.spatialContrast = key;
      element.style.setProperty("--spatial-color", color);
      element.style.setProperty("--spatial-edge", edge);
      element.toggleAttribute("data-blended-ink", !!origin);
      if (origin) element.style.setProperty("--ink-origin", origin);
      else element.style.removeProperty("--ink-origin");
    }
  }
  if (!mask && widget instanceof HTMLElement) {
    widget.style.removeProperty("--ink-map");
    widget.style.removeProperty("--ink-size");
  }
  for (const element of previous) {
    element.removeAttribute("data-blended-ink");
    element.removeAttribute("data-spatial-contrast");
    for (const property of PROPERTIES) element.style.removeProperty(property);
  }
}
