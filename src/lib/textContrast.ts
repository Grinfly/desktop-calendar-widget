export type Rgb = readonly [number, number, number];
export type BackdropSample = readonly [x: number, y: number, rgb: Rgb];
export const CONTRAST_MIDPOINT = 0.179;
const DOMINANT_BACKGROUND_SHARE = 0.75;

export const textEdgeColor = (color: string) => luminance(hexToRgb(color)) > CONTRAST_MIDPOINT ? "#000" : "#fff";

export function readableDefaultColor(background: Rgb) {
  return luminance(background) >= CONTRAST_MIDPOINT ? "#1c1a17" : "#faf8f2";
}

export function backdropForRegion(samples: readonly BackdropSample[], top: number, bottom: number): Rgb[] {
  return samples.filter(([, y]) => y >= top && y < bottom).map(([, , rgb]) => rgb);
}

export function classifyBackdropSides(samples: readonly BackdropSample[], top: number, bottom: number, card: Rgb, alpha: number) {
  const left = backdropForRegion(samples.filter(([x]) => x < 0.5), top, bottom);
  const right = backdropForRegion(samples.filter(([x]) => x >= 0.5), top, bottom);
  if (!left.length || !right.length) return null;
  const a = classifyBackdrop(left, card, alpha);
  const b = classifyBackdrop(right, card, alpha);
  const dark = (result: typeof a) => luminance(result.background) < CONTRAST_MIDPOINT;
  return !a.mixed && !b.mixed && dark(a) !== dark(b)
    ? { left: a.background, right: b.background }
    : null;
}

export function classifyBackdropRows(samples: readonly BackdropSample[], top: number, bottom: number, card: Rgb, alpha: number) {
  const rows = new Map<number, Rgb[]>();
  for (const [, y, rgb] of samples) {
    if (y < top || y >= bottom) continue;
    const row = rows.get(y);
    if (row) row.push(rgb);
    else rows.set(y, [rgb]);
  }

  const runs: { dark: boolean; first: number; last: number; colors: Rgb[] }[] = [];
  let current: (typeof runs)[number] | undefined;
  for (const [y, colors] of [...rows].sort(([a], [b]) => a - b)) {
    const row = classifyBackdrop(colors, card, alpha);
    if (row.mixed) { current = undefined; continue; }
    const dark = luminance(row.background) < CONTRAST_MIDPOINT;
    if (!current || current.dark !== dark) {
      current = { dark, first: y, last: y, colors: [] };
      runs.push(current);
    }
    current.last = y;
    current.colors.push(row.background);
  }

  // A single contrasting row (e.g. a window title bar) is not a stable split.
  const stable = runs.filter((run) => run.colors.length >= 2);
  if (!stable.some((run) => run.dark) || !stable.some((run) => !run.dark)) return [];
  let start = top;
  return stable.map((run, i) => {
    const next = stable[i + 1];
    const end = next ? (run.last + next.first) / 2 : bottom;
    const result = { top: start, bottom: end, background: classifyBackdrop(run.colors, card, 0).background };
    start = end;
    return result;
  });
}

export function hexToRgb(color: string): Rgb {
  const value = Number.parseInt(color.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

function rgbToHex(rgb: Rgb): string {
  return "#" + rgb.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("");
}

export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function blendRgb(a: Rgb, b: Rgb, fraction: number): Rgb {
  return [
    a[0] + (b[0] - a[0]) * fraction,
    a[1] + (b[1] - a[1]) * fraction,
    a[2] + (b[2] - a[2]) * fraction,
  ];
}

export function classifyBackdrop(samples: readonly Rgb[], card: Rgb, alpha: number) {
  if (samples.length === 0 || alpha === 1) return { background: card, mixed: false };
  const pixels = samples.map((sample) => {
    const rgb = blendRgb(sample, card, alpha);
    return { rgb, light: luminance(rgb) };
  }).sort((a, b) => a.light - b.light);
  const split = pixels.findIndex((pixel) => pixel.light >= CONTRAST_MIDPOINT);
  const darkCount = split < 0 ? pixels.length : split;
  // The sample nearest the boundary is the hardest to read in the dominant group.
  if (darkCount / pixels.length >= DOMINANT_BACKGROUND_SHARE) {
    return { background: pixels[darkCount - 1].rgb, mixed: false };
  }
  if ((pixels.length - darkCount) / pixels.length >= DOMINANT_BACKGROUND_SHARE) {
    return { background: pixels[darkCount].rgb, mixed: false };
  }
  const background = pixels.reduce<Rgb>((average, pixel, i) => blendRgb(average, pixel.rgb, 1 / (i + 1)), card);
  return { background, mixed: true };
}

export function contrastingTextColor(preferred: string, background: Rgb, ratio = 7): string {
  const bg = luminance(background);
  const contrast = (rgb: Rgb) => {
    const fg = luminance(rgb);
    return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  };
  const original = hexToRgb(preferred);
  // Aim for 7:1 on small text. Mid-tone backgrounds may need pure black or white.
  const targetRatio = Math.min(ratio, Math.max((bg + 0.05) / 0.05, 1.05 / (bg + 0.05)));
  if (contrast(original) >= targetRatio) return preferred;

  const near = (target: Rgb) => {
    if (contrast(target) < targetRatio) return undefined;
    let low = 0, high = 255;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      const candidate = hexToRgb(rgbToHex(blendRgb(original, target, middle / 255)));
      if (contrast(candidate) >= targetRatio) high = middle;
      else low = middle;
    }
    return { fraction: high, color: rgbToHex(blendRgb(original, target, high / 255)) };
  };
  const dark = near([0, 0, 0]);
  const light = near([255, 255, 255]);
  return dark && (!light || dark.fraction <= light.fraction)
    ? dark.color
    : light?.color ?? preferred;
}

// The native grid contains the final composited background, including the card.
// Use tile overlap rather than a screen half or a single point at the text centre.
export function localTextStyle(
  samples: readonly BackdropSample[],
  bounds: { left: number; right: number; top: number; bottom: number },
  textColor: (background: Rgb) => string,
) {
  const cells: { weight: number; light: number; rgb: Rgb }[] = [];
  let total = 0;
  for (const [x, y, rgb] of samples) {
    const dy = Math.min(bounds.bottom, y + 1 / 48) - Math.max(bounds.top, y - 1 / 48);
    if (dy <= 0) continue;
    const dx = Math.min(bounds.right, x + 1 / 64) - Math.max(bounds.left, x - 1 / 64);
    if (dx <= 0) continue;
    total += dx * dy;
    cells.push({ weight: dx * dy, light: luminance(rgb), rgb });
  }
  if (!cells.length) return null;
  cells.sort((a, b) => a.light - b.light);
  let weight = 0;
  const median = cells.find(c => (weight += c.weight) >= total / 2)!;
  const color = textColor(median.rgb);
  const ink = luminance(hexToRgb(color));
  // Large editors cover hundreds of tiles. Count the combined area, not
  // the fraction of a single tile (which can never reach 1% there).
  const unreadable = cells.reduce((sum, c) =>
    (Math.max(c.light, ink) + 0.05) / (Math.min(c.light, ink) + 0.05) < 4.5
      ? sum + c.weight : sum, 0);
  const crossing = unreadable > total * 0.01;
  return { color, crossing };
}

// Each tile keeps its last reliable brightness while the window is hidden or
// a transient overlay obscures a sample. Reject isolated glyph-sized changes.
export function stableBackdrop() {
  let last: readonly BackdropSample[] | null = null;
  const tiles = new Map<number, BackdropSample>();
  const candidates = new Map<number, number>();
  return (frame: readonly BackdropSample[] | null) => {
    if (!frame?.length) return last;
    const current = new Map<number, BackdropSample>();
    for (const sample of frame) {
      const [x, y] = sample;
      current.set(Math.floor(y * 24) * 32 + Math.floor(x * 32), sample);
    }
    // A window move or a new desktop changes many tiles at once. A few
    // changing tiles are more likely to be antialiasing or transient UI.
    let largeChanges = 0;
    for (const [key, sample] of current) {
      const before = tiles.get(key)?.[2][0];
      if (before !== undefined && Math.abs(before - sample[2][0]) >= 32) largeChanges++;
    }
    const sceneChanged = largeChanges >= Math.max(4, current.size * 0.15);
    for (const key of candidates.keys()) if (!current.has(key)) candidates.delete(key);
    let changed = false;
    for (const [key, sample] of current) {
      const before = tiles.get(key)?.[2][0];
      const value = sample[2][0];
      if (before !== undefined) {
        const delta = Math.abs(before - value);
        const flips = (before < 118) !== (value < 118);
        // A dead band prevents dithering across the black/white threshold.
        if ((!flips && delta < 12) || (flips && Math.abs(value - 118) < 4 && delta < 12)) {
          candidates.delete(key);
          continue;
        }
        const neighbors = [key - 32, key + 32];
        if (key % 32) neighbors.push(key - 1);
        if (key % 32 < 31) neighbors.push(key + 1);
        const matching = neighbors.filter(k => {
          const other = current.get(k)?.[2][0];
          return other !== undefined && Math.abs(other - value) < 35;
        }).length;
        if (flips && !matching) {
          candidates.delete(key);
          continue;
        }
        // Require repeated, same-side evidence near the contrast threshold.
        // A real change must eventually settle even within the dead band.
        if (!sceneChanged || matching < 2 || delta < 32) {
          const waiting = candidates.get(key);
          if (waiting === undefined || (waiting < 118) !== (value < 118) || Math.abs(waiting - value) > 12) {
            candidates.set(key, value);
            continue;
          }
        }
      }
      candidates.delete(key);
      tiles.set(key, sample);
      changed = true;
    }
    if (changed) last = [...tiles.values()];
    return last;
  };
}

// Three texels per sample keep the low-contrast transition near the boundary.
// Use the same palette as single-background labels, including custom colors.
export const INK_WIDTH = 32 * 3;
export const INK_HEIGHT = 24 * 3;
export function inkMap(samples: readonly BackdropSample[], textColor: (background: Rgb) => string) {
  const tiles: (Rgb | undefined)[] = new Array(32 * 24);
  for (const [x, y, background] of samples) {
    tiles[Math.floor(y * 24) * 32 + Math.floor(x * 32)] = hexToRgb(textColor(background));
  }
  const pixels = new Uint8ClampedArray(INK_WIDTH * INK_HEIGHT * 4);
  tiles.forEach((color, i) => {
    if (!color) return;
    const col = i % 32, row = Math.floor(i / 32);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const horizontal = col + dx >= 0 && col + dx < 32 ? tiles[i + dx] : undefined;
        const vertical = tiles[i + dy * 32];
        const offset = ((row * 3 + 1 + dy) * INK_WIDTH + col * 3 + 1 + dx) * 4;
        for (let c = 0; c < 3; c++) {
          pixels[offset + c] = color[c] * .9 + (horizontal ?? color)[c] * .05 + (vertical ?? color)[c] * .05;
        }
        pixels[offset + 3] = 255;
      }
    }
  });
  return pixels;
}
