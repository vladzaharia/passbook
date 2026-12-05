import { PAPER_SPECS, type PaperSize } from '@/passkit/template/paper.ts';

/** Sizes the print trade names in inches; the rest are metric. */
const INCHES = new Set<PaperSize>([
  'letter',
  'legal',
  'tabloid',
  'ledger',
  'half-letter',
  'third-letter',
  'postcard',
  'stub',
  'atb',
]);

/** True for the sizes the trade names in millimetres. */
export const isMetric = (size: PaperSize) => !INCHES.has(size);

const trim = (n: number) => String(Math.round(n * 100) / 100);

/** "8.5 \u00d7 11 in" or "210 \u00d7 297 mm": the sheet's size alone. */
export function paperSizeDimensions(size: PaperSize): string {
  const { widthMm, heightMm } = PAPER_SPECS[size];
  if (INCHES.has(size)) return `${trim(widthMm / 25.4)} \u00d7 ${trim(heightMm / 25.4)} in`;
  return `${trim(widthMm)} \u00d7 ${trim(heightMm)} mm`;
}

/** "Letter, 8.5 x 11 in": the name and the sheet's size, so no option reads as a bare code. */
export function paperSizeLabel(size: PaperSize): string {
  return `${PAPER_SPECS[size].label}, ${paperSizeDimensions(size)}`;
}
