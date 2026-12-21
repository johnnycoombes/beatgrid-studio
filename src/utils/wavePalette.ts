/**
 * 3-band waveform palettes and column painters matching ProLink-monitor
 * (web/wavepalette.json + web/wavepack.js).
 *
 * - "cdj3000" (default): mask mode — one distinct colour per band-combination overlap
 *   (low=blue, mid=amber, high=white, plus blended overlap masks).
 * - "beatlink": overlap mode — reference Beat Link layered drawing order.
 */

export type WavePaletteName = "cdj3000" | "beatlink";

export interface WavePalette {
  label: string;
  mode: "mask" | "overlap";
  low: string;
  mid: string;
  high: string;
  low_mid: string;
  low_high: string;
  mid_high: string;
  all: string;
}

export const MASK_KEYS: ReadonlyArray<
  keyof Omit<WavePalette, "label" | "mode">
> = ["low", "mid", "high", "low_mid", "low_high", "mid_high", "all"];

export const MASK_BITS: readonly number[] = [1, 2, 4, 3, 5, 6, 7];

export const WAVE_PALETTES: Record<WavePaletteName, WavePalette> = {
  cdj3000: {
    label: "CDJ-3000",
    mode: "mask",
    low: "#0055e1",
    mid: "#ffa600",
    high: "#ffffff",
    low_mid: "#b4690a",
    low_high: "#d2dcfa",
    mid_high: "#fff0d7",
    all: "#f5ebd7",
  },
  beatlink: {
    label: "Beat Link",
    mode: "overlap",
    low: "#2053d9",
    mid: "#f2aa3c",
    high: "#ffffff",
    low_mid: "#a96b27",
    low_high: "#ffffff",
    mid_high: "#ffffff",
    all: "#ffffff",
  },
};

export const DEFAULT_WAVE_PALETTE: WavePaletteName = "cdj3000";

function fillMirroredCol(
  ctx: CanvasRenderingContext2D,
  x: number,
  mid: number,
  px: number,
  colW: number,
): void {
  if (px < 0.4) return;
  ctx.fillRect(x, Math.round(mid - px), colW, Math.max(1, Math.round(px * 2)));
}

/**
 * Mirrored 3-band detail column (PWV7).
 * "mask" = CDJ-3000 colour per band combination; "overlap" = Beat Link reference method.
 */
export function paintBandColumn(
  ctx: CanvasRenderingContext2D,
  x: number,
  mid: number,
  lowPx: number,
  midPx: number,
  highPx: number,
  colW: number,
  pal: WavePalette = WAVE_PALETTES[DEFAULT_WAVE_PALETTE],
): void {
  if (pal.mode === "mask") {
    const hs = [lowPx, midPx, highPx];
    for (let k = 0; k < MASK_KEYS.length; k++) {
      let px = Infinity;
      for (let b = 0; b < 3; b++) {
        if (MASK_BITS[k] & (1 << b)) {
          if (hs[b] < px) px = hs[b];
        }
      }
      ctx.fillStyle = pal[MASK_KEYS[k]];
      fillMirroredCol(ctx, x, mid, px, colW);
    }
    return;
  }

  if (lowPx > midPx) {
    ctx.fillStyle = pal.low;
    fillMirroredCol(ctx, x, mid, lowPx, colW);
    ctx.fillStyle = pal.low_mid;
    fillMirroredCol(ctx, x, mid, midPx, colW);
  } else {
    if (Math.abs(lowPx - midPx) >= 0.4) {
      ctx.fillStyle = pal.mid;
      fillMirroredCol(ctx, x, mid, midPx, colW);
    }
    ctx.fillStyle = pal.low_mid;
    fillMirroredCol(ctx, x, mid, lowPx, colW);
  }
  ctx.fillStyle = pal.high;
  fillMirroredCol(ctx, x, mid, highPx, colW);
}

/**
 * PWV6 3-band overview column stacked bottom-up from ``bottom``:
 * total (high), low+mid (mid), low.
 */
export function paintStackedColumn(
  ctx: CanvasRenderingContext2D,
  x: number,
  bottom: number,
  height: number,
  low: number,
  md: number,
  hi: number,
  colW: number,
  pal: WavePalette = WAVE_PALETTES[DEFAULT_WAVE_PALETTE],
): void {
  const layers: Array<[number, string]> = [
    [low + md + hi, pal.high],
    [low + md, pal.mid],
    [low, pal.low],
  ];
  for (const [v, color] of layers) {
    const px = (v / 255) * height;
    if (px < 0.4) continue;
    ctx.fillStyle = color;
    ctx.fillRect(x, Math.round(bottom - px), colW, Math.max(1, Math.round(px)));
  }
}

/** Max-pool: index of the loudest stacked overview column in [a, b). */
export function stackedPick(
  low: number[],
  mid: number[],
  high: number[],
  a: number,
  b: number,
): number {
  let best = a;
  let top = -1;
  const end = Math.max(a + 1, b);
  for (let i = a; i < end; i++) {
    const t = (low[i] || 0) + (mid[i] || 0) + (high[i] || 0);
    if (t > top) {
      top = t;
      best = i;
    }
  }
  return best;
}

/** Max-pool each band independently across [a, b) so transients survive when zoomed out. */
export function maxPoolBands(
  low: number[],
  mid: number[],
  high: number[],
  a: number,
  b: number,
): [number, number, number] {
  let l = 0;
  let m = 0;
  let h = 0;
  const end = Math.max(a + 1, b);
  for (let i = a; i < end; i++) {
    if (low[i] > l) l = low[i];
    if (mid[i] > m) m = mid[i];
    if (high[i] > h) h = high[i];
  }
  return [l, m, h];
}
