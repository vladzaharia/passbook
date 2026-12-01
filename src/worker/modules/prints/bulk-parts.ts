/**
 * How a bulk job divides its tickets into PDFs (01 3.4, 5, 7.5): one group per size, a card's fronts
 * and backs apart, and a group cut where one PDF would pass the image budget.
 */
import { PAPER_SPECS, type PaperSize, stockOf } from '../../../passkit/template/paper-sizes.ts';
import type { BulkPrintPart, PrintFace } from '../../../shared/contracts/prints.ts';
import { printLabel } from '../../../shared/copy/print-stock.ts';
import { MAX_DISTINCT_IMAGES } from './pdf-images-types.ts';
import { MAX_IMAGE_PIXELS, PRINT_ART_MAX_PIXELS } from './pdf-png.ts';

/**
 * Pixels the images of one part may hold before it is cut. Each id counts once, at the pixels it
 * has up to its cap (4 MP for print art, 2 MP otherwise): about six full-size art images.
 */
export const PART_PIXEL_BUDGET = 24_000_000;

export interface PartImage {
  id: string;
  /** From the PNG header, so no pixel is decoded to plan. */
  pixels: number;
  /** A member photo: counted against the budget, not against the distinct-image cap. */
  photo: boolean;
}

/** The pixels a PNG will hold at most: its header size up to the cap its role allows. */
export function pixelsOf(bytes: Uint8Array, art: boolean, photo = false): number {
  const cap = art ? PRINT_ART_MAX_PIXELS : photo ? 1_000_000 : MAX_IMAGE_PIXELS;
  if (bytes.length < 24) return cap;
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Math.min(head.getUint32(16) * head.getUint32(20), cap);
}

/**
 * Cuts a group into runs in order. A run takes the next ticket unless that would pass the distinct
 * image cap or the pixel budget; a ticket alone in a run always stays (its own PDF has the same cap).
 */
export function splitByBudget<T>(items: readonly T[], imagesOf: (t: T) => PartImage[]): T[][] {
  const runs: T[][] = [];
  let run: T[] = [];
  let held = new Map<string, PartImage>();
  for (const item of items) {
    const own = new Map(imagesOf(item).map((i) => [i.id, i]));
    const fresh = [...own.values()].filter((i) => !held.has(i.id));
    const all = [...held.values(), ...fresh];
    const over =
      all.filter((i) => !i.photo).length > MAX_DISTINCT_IMAGES ||
      all.reduce((n, i) => n + i.pixels, 0) > PART_PIXEL_BUDGET;
    if (run.length > 0 && over) {
      runs.push(run);
      run = [];
      held = new Map();
    }
    for (const i of own.values()) held.set(i.id, i);
    run.push(item);
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** The faces a size's parts hold: a card has fronts and backs apart, any other size one part of everything. */
export function partFaces(asked: PrintFace, faced: boolean): PrintFace[] {
  if (!faced) return ['all'];
  return asked === 'all' ? ['front', 'back'] : [asked];
}

const WORD = { front: 'fronts', back: 'backs', all: '' } as const;

/** `Card, portrait · fronts`, `Paper, A4`; a size cut into several says `· 1 of 2`. */
export function partLabel(
  size: PaperSize,
  face: PrintFace,
  cut?: { n: number; of: number },
): string {
  const spec = PAPER_SPECS[size];
  const shape =
    stockOf(size) === 'card'
      ? spec.heightMm > spec.widthMm
        ? 'portrait'
        : 'landscape'
      : spec.label;
  const base = `${printLabel(size)}, ${shape}${WORD[face] ? ` · ${WORD[face]}` : ''}`;
  return cut && cut.of > 1 ? `${base} · ${cut.n} of ${cut.of}` : base;
}

export type StoredPart = BulkPrintPart & {
  /** Pages each ticket of the part drew, in order, so `order=reverse` turns whole tickets. */
  perTicket: number[];
};
