export type Rgb = readonly [number, number, number];
export interface ArtColors {
  foreground: Rgb;
  label: Rgb;
  background: Rgb;
}

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(Math.max(v, lo), hi);
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
export const WHITE: Rgb = [255, 255, 255];
/** Rec. 601 luma, 0..1. */
export const luma = (c: Rgb) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
/** Smoother than smoothstep at both ends, so a fade has no visible start or stop. */
export const ease = (t: number) => {
  const x = clamp(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** `rgb(r,g,b)` or `#rrggbb`; null when neither. */
export function parseColor(value: unknown): Rgb | null {
  if (typeof value !== 'string') return null;
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(value);
  if (rgb)
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map((n) =>
      Math.min(n, 255),
    ) as unknown as Rgb;
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  return hex
    ? ([0, 2, 4].map((i) =>
        Number.parseInt((hex[1] as string).slice(i, i + 2), 16),
      ) as unknown as Rgb)
    : null;
}

export const inkOf = (
  ink: string | undefined,
  colors: ArtColors,
  fallback: keyof ArtColors,
): Rgb =>
  ink === undefined
    ? colors[fallback]
    : ink in colors
      ? colors[ink as keyof ArtColors]
      : (parseColor(ink) ?? colors[fallback]);

/** Source-over of one flat colour at alpha `a` onto an RGBA buffer, quantised in 1/`steps`. */
export function blend(data: Uint8Array, i: number, c: Rgb, alpha: number, steps = 32): void {
  // Coverage steps in 1/`steps`: neighbouring pixels move all three channels together, so smooth
  // gradients land as flat runs that deflate well instead of +-1 flicker per channel.
  const a = Math.round(alpha * steps) / steps;
  if (a <= 0) return;
  for (let k = 0; k < 3; k++)
    data[i + k] = Math.round((data[i + k] as number) * (1 - a) + (c[k] as number) * a);
}
