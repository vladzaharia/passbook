import { blend, ease, type Rgb } from './color.ts';
import { POSTER, POSTER_ZONES } from './schema.ts';

/**
 * Darkens the poster's text areas toward the background colour so Apple's overlaid text keeps its
 * contrast on any art: a band under the header (heavier on the right, where the fields sit), and a
 * ramp that is solid under the code and the name and fields. `evenHead` takes the band's right-side
 * weight across the whole width, for a mark on the left.
 */
export function drawScrim(
  img: { width: number; height: number; data: Uint8Array },
  s: number,
  color: Rgb,
  opts: { evenHead?: boolean } = {},
): void {
  const headEnd = (POSTER_ZONES.header.y + POSTER_ZONES.header.h + 8) * s;
  const headFade = 64 * s;
  const footFrom = (POSTER_ZONES.qr.y - 22) * s;
  const footSolid = (POSTER_ZONES.footer.y - 4) * s;
  const sideFrom = POSTER.w * 0.25 * s;
  const sideTo = POSTER.w * 0.62 * s;
  for (let y = 0; y < img.height; y++) {
    const head = y < headEnd ? 1 : 1 - ease((y - headEnd) / headFade);
    const foot = ease((y - footFrom) / (footSolid - footFrom));
    if (head <= 0 && foot <= 0) continue;
    for (let x = 0; x < img.width; x++) {
      const side =
        opts.evenHead && head > 0 ? 1 : 0.5 + 0.5 * ease((x - sideFrom) / (sideTo - sideFrom));
      const a = 1 - (1 - 0.8 * head * side) * (1 - 0.92 * foot);
      blend(img.data, (y * img.width + x) * 4, color, a, 255);
    }
  }
}
