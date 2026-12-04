import type { ValidationIssue } from '../types.ts';

/** Which of a template's images a printed ticket draws: the logo, and the art slot its content names. */
interface ImageFile {
  name: string;
  slot: string;
  scale: number;
  locale?: string | undefined;
  stamps?: number | undefined;
}

/** The slots a paper band can use; `strip` is the coupon's. */
export const PAPER_SLOTS = ['logo', 'artwork', 'background', 'thumbnail', 'strip'] as const;

/** The largest own file of a slot (no localized or generated variants), by name. */
export function bestImage(files: readonly ImageFile[], slot: string): string | undefined {
  const own = files.filter(
    (f) => f.slot === slot && !f.locale && !f.stamps && !f.name.includes('/'),
  );
  return own.sort((a, b) => b.scale - a.scale)[0]?.name;
}

/** The slots the template has an image for. */
export const imageSlots = (files: readonly ImageFile[]): string[] =>
  PAPER_SLOTS.filter((slot) => bestImage(files, slot));

/** Print-only art slots: never signed into the pass, drawn by the printed ticket at 300 dpi. */
export const PRINT_ART_SLOTS = [
  'print-front',
  'print-back',
  'print-logo',
  'print-sponsor-1',
  'print-sponsor-2',
  'print-sponsor-3',
  'print-sponsor-4',
  'print-sponsor-5',
  'print-image-1',
  'print-image-2',
  'print-image-3',
  'print-image-4',
] as const;
export type PrintArtSlot = (typeof PRINT_ART_SLOTS)[number];

/** Print art is capped at 4 MP and 4 MB, above the 3.5 MP and 1 MB of the images a pass ships. */
export const PRINT_ART_MAX_PIXELS = 4_000_000;
export const PRINT_ART_MAX_BYTES = 4_000_000;

/** The largest box in mm each slot fills: a CR80 face, a 40 x 16 logo, a 30 x 12 sponsor. */
const PRINT_ART_BOX_MM: Record<PrintArtSlot, readonly [number, number]> = {
  'print-front': [85.6, 54],
  'print-back': [85.6, 54],
  'print-logo': [40, 16],
  'print-sponsor-1': [30, 12],
  'print-sponsor-2': [30, 12],
  'print-sponsor-3': [30, 12],
  'print-sponsor-4': [30, 12],
  'print-sponsor-5': [30, 12],
  // `image` blocks (03 3.3): a venue map or floor plan, up to a card face.
  'print-image-1': [85.6, 54],
  'print-image-2': [85.6, 54],
  'print-image-3': [85.6, 54],
  'print-image-4': [85.6, 54],
};

const PRINT_DPI = 300;
const toPx = (mm: number) => Math.ceil((mm / 25.4) * PRINT_DPI);

/** The print slot a file name is, or null. */
export const printArtSlot = (name: string): PrintArtSlot | null =>
  PRINT_ART_SLOTS.find((slot) => name === `${slot}.png`) ?? null;

/** Pixels a slot needs for 300 dpi at its largest use, long side first. */
export function printArtMinPx(slot: PrintArtSlot): { long: number; short: number } {
  const [a, b] = PRINT_ART_BOX_MM[slot];
  return { long: toPx(Math.max(a, b)), short: toPx(Math.min(a, b)) };
}

/** A terse reason when the image is too small for 300 dpi at its largest use, else null. */
export function printArtResolution(
  slot: PrintArtSlot,
  width: number,
  height: number,
): string | null {
  const need = printArtMinPx(slot);
  if (Math.max(width, height) >= need.long && Math.min(width, height) >= need.short) return null;
  return `${width} × ${height} px. Needs ${need.long} × ${need.short} px for 300 dpi.`;
}

const warn = (code: string, message: string, path: string): ValidationIssue => ({
  severity: 'warning',
  code,
  message,
  path,
});

/** The PAPER_ART_RES warning for a print file of this size, or null. */
export function printArtIssue(name: string, width: number, height: number): ValidationIssue | null {
  const slot = printArtSlot(name);
  const low = slot ? printArtResolution(slot, width, height) : null;
  return low ? warn('PAPER_ART_RES', low, name) : null;
}
