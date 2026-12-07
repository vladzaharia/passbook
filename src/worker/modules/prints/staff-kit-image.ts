import type { PDFDocument } from 'pdf-lib';
import type { Pen } from './pdf-kit.ts';
import { embedPixels, type PdfPicture, readPng } from './pdf-png.ts';
import type { KitPage } from './staff-kit-model.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/**
 * A picture a kit page draws: PNG bytes with an id that names the content. The layout snapshot and the edition
 * see only the id, never the bytes. Shared by the Practice pack and the pocket cards.
 */
export class KitImage {
  readonly id: string;
  readonly bytes: Uint8Array;
  constructor(id: string, bytes: Uint8Array) {
    this.id = id;
    this.bytes = bytes;
  }
  toJSON() {
    return { image: this.id };
  }
}

/** Looks up a picture in `doc`: decoded once per image (bounded decoder), embedded once; null when refused. */
export function pictures(doc: PDFDocument, mono: boolean) {
  const seen = new Map<string, PdfPicture | null>();
  return (img: KitImage, wMm: number, hMm: number): PdfPicture | null => {
    if (seen.has(img.id)) return seen.get(img.id) ?? null;
    const px = readPng(img.bytes, { wMm, hMm, mode: 'contain' });
    if (px && mono)
      for (let i = 0; i < px.rgb.length; i += 3) {
        const v = Math.round(
          0.2126 * (px.rgb[i] ?? 0) + 0.7152 * (px.rgb[i + 1] ?? 0) + 0.0722 * (px.rgb[i + 2] ?? 0),
        );
        px.rgb.fill(v, i, i + 3);
      }
    const out = px ? embedPixels(doc, px) : null;
    seen.set(img.id, out);
    return out;
  };
}

export type PictureOf = ReturnType<typeof pictures>;

/**
 * The org mark in a square: its logo when it has one, else its accent square with the initial. The edition of a
 * kit includes the logo id, so a new logo is a new edition.
 */
export function logoTile(
  page: KitPage,
  box: { x: number; y: number; w: number; h: number },
  m: { orgName: string; accent: string; logo?: KitImage | null },
  ink: string,
  size: 'standard' | 'large' = 'standard',
): void {
  const letter = ([...m.orgName][0] ?? '').toUpperCase();
  const st = typeStyle('heading', size, ink);
  const r = pt(3);
  if (m.logo) {
    page.image(m.logo, box, { letter, fill: m.accent, st, r });
    return;
  }
  page.rect(box, { fill: m.accent, r });
  page.text(letter, box.x, box.y + (box.h - page.pen.lineHeight(st)) / 2, st, 'center', box.w);
}

/** Draws one image item: the logo contained in its box, or its alt square. */
export function drawImage(
  pen: Pen,
  it: {
    img: KitImage;
    box: { x: number; y: number; w: number; h: number };
    alt: { letter: string; fill: string; st: ReturnType<typeof typeStyle>; r: number };
  },
  of: PictureOf | undefined,
): void {
  const pic = of?.(it.img, it.box.w, it.box.h);
  if (pic) {
    pen.contain(pic, it.box);
    return;
  }
  pen.fillBox(it.box, it.alt.fill, it.alt.r);
  const { box, alt } = it;
  pen.text(
    alt.letter,
    box.x,
    box.y + (box.h - pen.lineHeight(alt.st)) / 2,
    alt.st,
    'center',
    box.w,
  );
}
