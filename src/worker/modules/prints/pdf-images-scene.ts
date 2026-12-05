/**
 * Images of a laid-out scene for the PDF pen. Boxes come from the scene's image items. Each image
 * (by content id) is decoded once, at the largest box any item gives it, and every smaller use
 * draws the same embedded picture, so the cap counts distinct images and not their sizes.
 */
import type { PDFDocument, PDFRef } from 'pdf-lib';
import type { Scene, SceneGradient, SceneImage, SceneItem } from '../../../passkit/print/scene.ts';
import { PRINT_BULK_MAX } from '../../../shared/contracts/prints.ts';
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

const MAX_PHOTOS = PRINT_BULK_MAX;

export interface SceneImageOptions {
  /** 300 on a card, 150 on paper: the resolution the largest box is decoded for. */
  dpi: number;
  /** Refs of print art, which may be up to 4 MP and 4 MB; other images keep the smaller caps. */
  art?: ReadonlySet<string>;
  /** Refs of member photos: one per pass, so a bulk of badges has its own cap, not the shared one. */
  photos?: ReadonlySet<string>;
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

/** Millimetres one source pixel covers: the larger it is, the more pixels the use needs. */
function mmPerPixel(item: SceneImage, size: { w: number; h: number } | undefined): number {
  if (!size) return item.w * item.h;
  const [rw, rh] = [item.w / size.w, item.h / size.h];
  return item.fit === 'cover' ? Math.max(rw, rh) : Math.min(rw, rh);
}

/**
 * The use of each image id across the scenes that needs the most pixels, as the fit the decoder
 * shrinks to. That depends on the fit mode and the aspect ratio, not on the box area.
 */
export function largestBoxes(
  scenes: readonly Scene[],
  idOf: (ref: string) => string | undefined,
  sizeOf: (ref: string) => { w: number; h: number } | undefined = () => undefined,
): Map<string, PictureFit> {
  const best = new Map<string, PictureFit>();
  const need = new Map<string, number>();
  for (const scene of scenes)
    for (const page of scene.pages)
      walk(page.items, (item) => {
        const id = idOf(item.ref);
        if (id === undefined) return;
        const mm = mmPerPixel(item, sizeOf(item.ref));
        const known = need.get(id);
        if (known === undefined || mm > known) {
          need.set(id, mm);
          best.set(id, { wMm: item.w, hMm: item.h, mode: item.fit });
        }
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
  const boxes = largestBoxes(scenes, idOf, (ref) => {
    const b = sources.get(ref)?.bytes;
    if (!b || b.length < 24) return undefined;
    const head = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { w: head.getUint32(16), h: head.getUint32(20) };
  });
  const idsOf = (refs: ReadonlySet<string> | undefined) => {
    const ids = new Set<string>();
    for (const ref of refs ?? []) {
      const id = idOf(ref);
      if (id !== undefined) ids.add(id);
    }
    return ids;
  };
  const isArt = idsOf(options.art);
  const isPhoto = idsOf(options.photos);
  const pixelsById = new Map<string, Pixels | undefined>();
  let distinct = 0;
  let photos = 0;
  const decode = (src: ImageSource): Pixels | undefined => {
    if (pixelsById.has(src.id)) return pixelsById.get(src.id);
    let pixels: Pixels | undefined;
    const fit = boxes.get(src.id);
    if (!fit) return undefined;
    const photo = isPhoto.has(src.id);
    if (photo ? photos >= MAX_PHOTOS : distinct >= MAX_DISTINCT_IMAGES)
      options.onImageError?.(src.id, 'limit');
    else {
      if (photo) photos++;
      else distinct++;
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
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
  const n = Number.parseInt(full, 16);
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
