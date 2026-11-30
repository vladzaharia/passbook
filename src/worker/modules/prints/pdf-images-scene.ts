/**
 * Images of a laid-out scene for the PDF pen. Boxes come from the scene's image items. Each image
 * (by content id) is decoded once, at the largest box any item gives it, and every smaller use
 * draws the same embedded picture, so the cap counts distinct images and not their sizes.
 */
import type { PDFDocument, PDFRef } from 'pdf-lib';
import type { Scene, SceneGradient, SceneImage, SceneItem } from '../../../passkit/print/scene.ts';
import { type ImageSource, MAX_DISTINCT_IMAGES } from './pdf-images-types.ts';
import { PT } from './pdf-kit.ts';
import {
  embedPixels,
  type PdfPicture,
  type PictureFit,
  type Pixels,
  PRINT_ART_MAX_BYTES,
  PRINT_ART_MAX_PIXELS,
  readPng,
} from './pdf-png.ts';
import { embedGrey, fadeAlpha } from './pdf-png-effects.ts';

export interface SceneImageOptions {
  /** 300 on a card, 150 on paper: the resolution the largest box is decoded for. */
  dpi: number;
  /** Refs of print art, which may be up to 4 MP and 4 MB; other images keep the smaller caps. */
  art?: ReadonlySet<string>;
  /** Mono output: every image is embedded as greyscale. */
  mono?: boolean;
  onImageError?: (id: string, reason: 'invalid' | 'limit') => void;
}

export interface SceneImageStats {
  decodes: number;
  /** Pixels held after the shrink to print resolution. */
  pixels: number;
}

export interface SceneImages {
  pictureOf(item: SceneImage): PdfPicture | undefined;
  stats: SceneImageStats;
}

function walk(items: readonly SceneItem[], visit: (item: SceneImage) => void): void {
  for (const item of items) {
    if (item.type === 'image') visit(item);
    else if (item.type === 'clip' || item.type === 'group') walk(item.items, visit);
  }
}

/** The largest-area use of each image id across the scenes, as the fit the decoder shrinks to. */
export function largestBoxes(
  scenes: readonly Scene[],
  idOf: (ref: string) => string | undefined,
): Map<string, PictureFit> {
  const best = new Map<string, PictureFit>();
  for (const scene of scenes)
    for (const page of scene.pages)
      walk(page.items, (item) => {
        const id = idOf(item.ref);
        if (id === undefined) return;
        const known = best.get(id);
        if (!known || item.w * item.h > known.wMm * known.hMm)
          best.set(id, { wMm: item.w, hMm: item.h, mode: item.fit });
      });
  return best;
}

export function embedSceneImages(
  doc: PDFDocument,
  scenes: readonly Scene[],
  sources: ReadonlyMap<string, ImageSource>,
  options: SceneImageOptions,
): SceneImages {
  const stats: SceneImageStats = { decodes: 0, pixels: 0 };
  const idOf = (ref: string) => sources.get(ref)?.id;
  const boxes = largestBoxes(scenes, idOf);
  const isArt = new Set<string>();
  for (const ref of options.art ?? []) {
    const id = idOf(ref);
    if (id !== undefined) isArt.add(id);
  }
  const pixelsById = new Map<string, Pixels | undefined>();
  let distinct = 0;
  const decode = (src: ImageSource): Pixels | undefined => {
    if (pixelsById.has(src.id)) return pixelsById.get(src.id);
    let pixels: Pixels | undefined;
    const fit = boxes.get(src.id);
    if (!fit) return undefined;
    if (distinct >= MAX_DISTINCT_IMAGES) options.onImageError?.(src.id, 'limit');
    else {
      distinct++;
      const limits = isArt.has(src.id)
        ? { maxPixels: PRINT_ART_MAX_PIXELS, maxBytes: PRINT_ART_MAX_BYTES }
        : undefined;
      pixels = readPng(src.bytes, fit, limits, options.dpi) ?? undefined;
      if (pixels) {
        stats.decodes++;
        stats.pixels += pixels.width * pixels.height;
      } else options.onImageError?.(src.id, 'invalid');
    }
    pixelsById.set(src.id, pixels);
    return pixels;
  };
  const embedded = new Map<string, PdfPicture>();
  return {
    stats,
    pictureOf(item) {
      const src = sources.get(item.ref);
      if (!src) return undefined;
      const pixels = decode(src);
      if (!pixels) return undefined;
      const grey = options.mono || item.greyscale === true;
      const key = `${src.id}|${item.fade ?? ''}|${grey ? 'g' : 'c'}`;
      let picture = embedded.get(key);
      if (!picture) {
        const px = item.fade ? fadeAlpha(pixels, item.fade) : pixels;
        picture = grey ? embedGrey(doc, px) : embedPixels(doc, px);
        embedded.set(key, picture);
      }
      return picture;
    },
  };
}

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * An axial shading (PDF type 2) for a gradient over a w x h mm box, in box-local points with y up.
 * Paint it with `sh` inside a clip over any image or rect; 0 degrees runs top to bottom.
 */
export function gradientShading(
  doc: PDFDocument,
  gradient: SceneGradient,
  wMm: number,
  hMm: number,
): PDFRef {
  const ctx = doc.context;
  const a = (gradient.angle * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const half = ((Math.abs(wMm * dx) + Math.abs(hMm * dy)) / 2) * PT;
  const cx = (wMm * PT) / 2;
  const cy = (hMm * PT) / 2;
  const fn = ctx.obj({
    FunctionType: 2,
    Domain: [0, 1],
    C0: rgb(gradient.from),
    C1: rgb(gradient.to),
    N: 1,
  });
  return ctx.register(
    ctx.obj({
      ShadingType: 2,
      ColorSpace: 'DeviceRGB',
      Coords: [cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half],
      Function: fn,
      Extend: [true, true],
    }),
  );
}
