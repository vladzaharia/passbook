// The art compositor: draws a photo layer (or its fallback) and the scrim over a poster's base
// artwork. Plain arithmetic only (no randomness), so the same input gives the same bytes anywhere.
import type { Rgba } from '../stamps/png.ts';
import { type ArtColors, blend, clamp, inkOf, luma, mix, type Rgb, WHITE } from './color.ts';
import { lineDetail, smoothBase } from './detail.ts';
import { fallbackField } from './fallback.ts';
import { layerMask } from './mask.ts';
import { photoSampler } from './photo.ts';
import { type PhotoLayer, POSTER } from './schema.ts';
import { drawScrim } from './scrim.ts';

export { type ArtColors, parseColor, type Rgb } from './color.ts';

export const ART_COMPOSITOR_VERSION = 3;

export interface ArtInput {
  base: Rgba;
  /** Straight RGBA photo, any size; null draws the fallback. */
  photo: Rgba | null;
  layer: PhotoLayer;
  scrim: boolean;
  colors: ArtColors;
  /** The fallback's letters; empty draws a silhouette. */
  initials: string;
}

/** Darkens the midtones, so a photo sits in the poster's shadows and only its highlights take the brand colour. */
const TONE_GAMMA = 1.5;
/** How strongly the base art's lines are redrawn over a layer, per unit of detail opacity. */
const DETAIL_GAIN = 3;

/** Mean luminance of the base art under the layer, from a sparse sample. */
function baseLuma(base: Rgba, x0: number, y0: number, x1: number, y1: number): number {
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 16)
    for (let x = x0; x < x1; x += 16) {
      const i = (y * base.width + x) * 4;
      sum += luma([base.data[i] as number, base.data[i + 1] as number, base.data[i + 2] as number]);
      n++;
    }
  return n ? sum / n : 0;
}

export function composeArtwork(input: ArtInput): Rgba {
  const { base, photo, layer, colors } = input;
  const s = base.width / POSTER.w;
  const out: Rgba = { width: base.width, height: base.height, data: new Uint8Array(base.data) };
  const x0 = Math.max(0, Math.floor(layer.box.x * s));
  const y0 = Math.max(0, Math.floor(layer.box.y * s));
  const x1 = Math.min(out.width, Math.ceil((layer.box.x + layer.box.w) * s));
  const y1 = Math.min(out.height, Math.ceil((layer.box.y + layer.box.h) * s));
  const mask = layerMask(layer, s);
  const opacity = layer.opacity ?? 0.92;
  const detail = layer.detail ?? { order: 'over', opacity: 0.7 };
  const lines =
    detail.order === 'over' && detail.opacity > 0
      ? lineDetail(base, x0, y0, x1, y1, Math.max(2, Math.round(s * 2.3)))
      : null;
  const light = inkOf(layer.ink, colors, 'label');
  const dark = colors.background;
  const inverted = baseLuma(base, x0, y0, x1, y1) > 0.55; // light art: the photo becomes ink on paper
  const levels = layer.levels ?? 10;
  // Posterised, but with soft risers: a tone stays flat over most of a level and eases to the next
  // over the rest, so levels read as shading and not as stair-steps.
  const step = (t: number) => {
    const pos = clamp(t) * (levels - 1);
    const k = Math.min(Math.floor(pos), levels - 2);
    const f = clamp((pos - k - 0.2) / 0.6);
    return (k + f * f * (3 - 2 * f)) / (levels - 1);
  };
  const peak = mix(light, WHITE, 0.3);
  // On dark art tones climb from the shadows to the brand colour; on light art they run from a deep
  // brand shade down to a tint that is always darker than the paper, so a face never turns into a hole.
  const deep = mix(light, [0, 0, 0], 0.45);
  const midTint = mix(dark, light, 0.6);
  const highTint = mix(dark, light, 0.22);
  const duo = (t: number): Rgb =>
    inverted
      ? t < 0.5
        ? mix(deep, midTint, t / 0.5)
        : mix(midTint, highTint, (t - 0.5) / 0.5)
      : t < 0.6
        ? mix(dark, light, t / 0.6)
        : mix(light, peak, (t - 0.6) / 0.4);
  const smooth = lines ? smoothBase(base, x0, y0, x1, y1, Math.max(8, Math.round(s * 20))) : null;
  const sampled = photo ? photoSampler(photo, layer, s) : null;
  const field = photo ? null : fallbackField(layer, s, input.initials);
  const markInk = mix(dark, light, 0.72);

  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      const cover = mask(px + 0.5, py + 0.5);
      if (cover <= 0) continue;
      const i = (py * out.width + px) * 4;
      const at0 = ((py - y0) * (x1 - x0) + (px - x0)) * 3;
      if (smooth)
        for (let k = 0; k < 3; k++)
          out.data[i + k] = Math.round(
            (base.data[i + k] as number) * (1 - cover) + (smooth[at0 + k] as number) * cover,
          );
      let shown = 0;
      if (sampled) {
        const raw = sampled.sample(px, py);
        const t = step(clamp((luma(raw) - sampled.lo) / (sampled.hi - sampled.lo)) ** TONE_GAMMA);
        const c: Rgb =
          layer.treatment === 'natural'
            ? (raw.map(
                (v) => Math.round((v / 255) * (levels - 1)) * (255 / (levels - 1)),
              ) as unknown as Rgb)
            : layer.treatment === 'mono'
              ? mix(dark, colors.foreground, inverted ? 1 - t : t)
              : duo(t);
        shown = cover * opacity;
        blend(out.data, i, c, shown, 255);
      } else if (field) {
        const glow = field.glow(px + 0.5, py + 0.5) * 0.34 * cover;
        blend(out.data, i, light, glow, 255);
        const mark = field.mark(px + 0.5, py + 0.5) * cover * opacity;
        blend(out.data, i, markInk, mark);
        shown = glow * 2; // lines run behind the monogram, so its letters stay readable
      }
      if (lines && shown > 0) {
        const at = ((py - y0) * (x1 - x0) + (px - x0)) * 3;
        const g = detail.opacity * DETAIL_GAIN * Math.min(shown, 1);
        for (let k = 0; k < 3; k++)
          out.data[i + k] = Math.round(
            clamp((out.data[i + k] as number) + (lines[at + k] as number) * g, 0, 255),
          );
      }
    }
  if (input.scrim) drawScrim(out, s, colors.background);
  return out;
}
