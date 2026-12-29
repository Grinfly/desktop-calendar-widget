import { localTextStyle, textEdgeColor, type BackdropSample, type Rgb } from "./textContrast";

interface SpatialContrast {
  samples: readonly BackdropSample[];
  textColor: (background: Rgb) => string;
}

const PROPERTIES = ["--spatial-color", "--spatial-edge"] as const;
const CONTROLS = "button, input, select, textarea, .settings-select-wrap";
const SOLID_CONTROLS = "dialog, [data-contrast-surface], .task-add-button, .confirm-btn.danger, .picker-month-cell.active, .day-badge-label";

function textBounds(element: HTMLElement, range: Range) {
  if (element.matches("textarea")) return element.getBoundingClientRect();
  const nodes = Array.from(element.childNodes).filter(node =>
    node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
  if (!nodes.length) return element.matches(CONTROLS) ? element.getBoundingClientRect() : null;
  range.setStartBefore(nodes[0]);
  range.setEndAfter(nodes[nodes.length - 1]);
  const text = range.getBoundingClientRect();
  // A clamped title still has layout boxes for its hidden lines.
  const box = element.getBoundingClientRect();
  const left = Math.max(text.left, box.left), top = Math.max(text.top, box.top);
  return new DOMRect(left, top, Math.max(0, Math.min(text.right, box.right) - left),
    Math.max(0, Math.min(text.bottom, box.bottom) - top));
}

export function applySpatialContrast(contrast?: SpatialContrast) {
  const widget = document.querySelector(".widget-card");
  if (!widget) return;
  const previous = new Set(widget.querySelectorAll<HTMLElement>("[data-spatial-contrast]"));
  if (contrast?.samples.length) {
    const { samples, textColor } = contrast;
    const rect = widget.getBoundingClientRect();
    const range = document.createRange();
    const planned: { element: HTMLElement; color: string; edge: string }[] = [];
    for (const element of widget.querySelectorAll<HTMLElement>(
      `${CONTROLS}, label, span, p, small, strong, div, li, h2, h3`,
    )) {
      if (element.closest(SOLID_CONTROLS)) continue;
      const b = textBounds(element, range);
      if (!b || !b.width || !b.height || !rect.width || !rect.height) continue;
      const style = localTextStyle(samples, {
        left: (b.left - rect.left) / rect.width, right: (b.right - rect.left) / rect.width,
        top: (b.top - rect.top) / rect.height, bottom: (b.bottom - rect.top) / rect.height,
      }, textColor, element.style.getPropertyValue("--spatial-color"));
      if (style) planned.push({ element, color: style.color, edge: style.edge });
    }
    // Batch geometry reads before changing styles.
    for (const { element, color, edge: strength } of planned) {
      previous.delete(element);
      const key = color + strength;
      if (element.dataset.spatialContrast === key) continue;
      const edge = textEdgeColor(color);
      element.dataset.spatialContrast = key;
      element.style.setProperty("--spatial-color", color);
      element.style.setProperty("--spatial-edge", edge);
      element.dataset.contrastEdge = strength;
    }
  }
  for (const element of previous) {
    element.removeAttribute("data-contrast-edge");
    element.removeAttribute("data-spatial-contrast");
    for (const property of PROPERTIES) element.style.removeProperty(property);
  }
}
