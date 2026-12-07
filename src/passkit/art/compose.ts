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

export const ART_COMPOSITOR_VERSION = 8;

export interface ArtInput {
  base: Rgba;
  /** Straight RGBA photo, any size; null draws the fallback. */
  photo: Rgba | null;
  /** The holder's head in the photo, normalised; absent crops by the layer's anchor. */
  focus?: Focus | null;
  layer: PhotoLayer;
  scrim: boolean;
  /** The scrim's header band at full weight across the width, under a TrueTag on the left. */
  evenHead?: boolean;
  colors: ArtColors;
  /** The fallback's letters; empty draws a silhouette. */
  initials: string;
}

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
  const ink = inkOf(layer.ink, colors, 'label');
  const ground = colors.background;
  const treatment = treatmentOf(layer, ground, ink);
  const view = photo ? photoView(photo, layer, s, input.focus ?? null, treatment.blur) : null;
  // Under the layer the art's gradients are smoothed so they cannot band. Under a photo its lines fade
  // out with the mask and return below the soft edge; without one they are redrawn behind the mark.
  const smooth =
    detail.order === 'over' && detail.opacity > 0
      ? smoothBase(base, x0, y0, x1, y1, Math.max(8, Math.round(s * 20)))
      : null;
  const lines =
    smooth && !view ? lineDetail(base, x0, y0, x1, y1, Math.max(2, Math.round(s * 2.3))) : null;
  const mark = view ? null : fallbackField(layer, s, input.initials);
  const markInk = mix(ground, ink, 0.6);

  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      const cover = mask(px + 0.5, py + 0.5);
      if (cover <= 0) continue;
      const i = (py * out.width + px) * 4;
      const at = ((py - y0) * (x1 - x0) + (px - x0)) * 3;
      if (smooth)
        for (let k = 0; k < 3; k++)
          out.data[i + k] = Math.round(
            (base.data[i + k] as number) * (1 - cover) +
              ((smooth[at + k] as number) + (lines ? (lines[at + k] as number) : 0)) * cover,
          );
      if (view) {
        blend(
          out.data,
          i,
          quant(treatment.color(view.sharp(px, py), view.soft(px, py), view.subject(px, py))),
          cover * opacity * view.edge(px + 0.5, py + 0.5),
        );
      } else if (mark) {
        blend(out.data, i, markInk, mark(px + 0.5, py + 0.5) * cover * opacity);
      }
    }
  if (input.scrim) drawScrim(out, s, colors.background, { evenHead: input.evenHead === true });
  return out;
}
