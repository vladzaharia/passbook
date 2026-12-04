// The art compositor: draws a photo layer (or its fallback) and the scrim over a poster's base
// artwork. Plain arithmetic only (no randomness), so the same input gives the same bytes anywhere.
import type { Rgba } from '../stamps/png.ts';
import { type ArtColors, blend, clamp, inkOf, mix, type Rgb } from './color.ts';
import { lineDetail, smoothBase } from './detail.ts';
import { fallbackField } from './fallback.ts';
import { layerMask } from './mask.ts';
import { photoView } from './photo.ts';
import { type Focus, type PhotoLayer, POSTER } from './schema.ts';
import { drawScrim } from './scrim.ts';
import { treatmentOf } from './treat.ts';

export { type ArtColors, parseColor, type Rgb } from './color.ts';

export const ART_COMPOSITOR_VERSION = 4;

export interface ArtInput {
  base: Rgba;
  /** Straight RGBA photo, any size; null draws the fallback. */
  photo: Rgba | null;
  /** The holder's head in the photo, normalised; absent crops by the layer's anchor. */
  focus?: Focus | null;
  layer: PhotoLayer;
  scrim: boolean;
  colors: ArtColors;
  /** The fallback's letters; empty draws a silhouette. */
  initials: string;
}

/** How strongly the base art's lines are redrawn over a layer, per unit of detail opacity. */
const DETAIL_GAIN = 3;
/** Photo colours land on multiples of this: invisible in a photo's grain, and a third smaller as PNG. */
const QUANT = 8;
const quant = (c: Rgb): Rgb =>
  c.map((v) => Math.min(255, Math.round(clamp(v, 0, 255) / QUANT) * QUANT)) as unknown as Rgb;

export function composeArtwork(input: ArtInput): Rgba {
  const { base, photo, layer, colors } = input;
  const s = base.width / POSTER.w;
  const out: Rgba = { width: base.width, height: base.height, data: new Uint8Array(base.data) };
  const x0 = Math.max(0, Math.floor(layer.box.x * s));
  const y0 = Math.max(0, Math.floor(layer.box.y * s));
  const x1 = Math.min(out.width, Math.ceil((layer.box.x + layer.box.w) * s));
  const y1 = Math.min(out.height, Math.ceil((layer.box.y + layer.box.h) * s));
  const mask = layerMask(layer, s);
  const opacity = layer.opacity ?? 1;
  const detail = layer.detail ?? { order: 'over', opacity: 0.7 };
  const lines =
    detail.order === 'over' && detail.opacity > 0
      ? lineDetail(base, x0, y0, x1, y1, Math.max(2, Math.round(s * 2.3)))
      : null;
  const ink = inkOf(layer.ink, colors, 'label');
  const ground = colors.background;
  const treatment = treatmentOf(layer, ground, ink);
  const view = photo ? photoView(photo, layer, s, input.focus ?? null, treatment.blur) : null;
  // Under the layer's soft edge the art's gradients show; smoothed, they cannot band.
  const smooth = lines ? smoothBase(base, x0, y0, x1, y1, Math.max(8, Math.round(s * 20))) : null;
  const mark = view ? null : fallbackField(layer, s, input.initials);
  const markInk = mix(ground, ink, 0.6);

  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      const cover = mask(px + 0.5, py + 0.5);
      if (cover <= 0) continue;
      const i = (py * out.width + px) * 4;
      const at = ((py - y0) * (x1 - x0) + (px - x0)) * 3;
      let shown = 0;
      if (smooth)
        for (let k = 0; k < 3; k++)
          out.data[i + k] = Math.round(
            (base.data[i + k] as number) * (1 - cover) + (smooth[at + k] as number) * cover,
          );
      if (view) {
        const sub = view.subject(px, py);
        shown = cover * opacity * view.edge(px + 0.5, py + 0.5);
        blend(
          out.data,
          i,
          quant(treatment.color(view.sharp(px, py), view.soft(px, py), sub)),
          shown,
        );
        // The art's lines run through the surroundings but never across the holder's face.
        shown *= 1 - sub;
      } else if (mark) {
        blend(out.data, i, markInk, mark(px + 0.5, py + 0.5) * cover * opacity);
      }
      if (lines && shown > 0) {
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
