/** Pixel effects baked in before embedding: a fade out towards an edge, and greyscale for mono. */
import { zlibSync } from 'fflate';
import type { PDFDocument } from 'pdf-lib';
import type { PdfPicture, Pixels } from './pdf-png.ts';

export type FadeEdge = 'top' | 'bottom' | 'left' | 'right';

/** Scales alpha from 1 at the far side to 0 at `edge`, so the image melts into what is under it. */
export function fadeAlpha(px: Pixels, edge: FadeEdge): Pixels {
  const alpha = new Uint8Array(px.alpha.length);
  for (let y = 0; y < px.height; y++)
    for (let x = 0; x < px.width; x++) {
      const t =
        edge === 'top'
          ? y / (px.height - 1 || 1)
          : edge === 'bottom'
            ? 1 - y / (px.height - 1 || 1)
            : edge === 'left'
              ? x / (px.width - 1 || 1)
              : 1 - x / (px.width - 1 || 1);
      const i = y * px.width + x;
      alpha[i] = Math.round((px.alpha[i] as number) * t);
    }
  return { ...px, alpha };
}

/** Rec. 601 luma, one byte per pixel. */
export function lumaOf(px: Pixels): Uint8Array {
  const grey = new Uint8Array(px.width * px.height);
  for (let i = 0; i < grey.length; i++)
    grey[i] = Math.round(
      0.299 * (px.rgb[i * 3] as number) +
        0.587 * (px.rgb[i * 3 + 1] as number) +
        0.114 * (px.rgb[i * 3 + 2] as number),
    );
  return grey;
}

/** Embeds pixels as a one-channel DeviceGray image (a third of the RGB size), with a soft mask when needed. */
export function embedGrey(doc: PDFDocument, px: Pixels): PdfPicture {
  const ctx = doc.context;
  const base = {
    Type: 'XObject',
    Subtype: 'Image',
    Width: px.width,
    Height: px.height,
    BitsPerComponent: 8,
    ColorSpace: 'DeviceGray',
    Filter: 'FlateDecode',
  };
  const mask = px.alpha.every((a) => a === 255)
    ? undefined
    : ctx.register(ctx.stream(zlibSync(px.alpha), base));
  const ref = ctx.register(
    ctx.stream(zlibSync(lumaOf(px)), { ...base, ...(mask ? { SMask: mask } : {}) }),
  );
  return { ref, width: px.width, height: px.height };
}
