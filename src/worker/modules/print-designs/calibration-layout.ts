import type { Box } from '../prints/pdf-kit.ts';

/** One dot of the 300 dpi card raster, in mm. */
export const DOT_MM = 25.4 / 300;
export const SAFE_MM = 3;
export const EDGE_TICK_MM = 1;
export const PUNCH_MM = { w: 25, h: 13 };
/** A 25-module symbol, like the print code. */
export const QR_MODULES = 25;
export const QUIET_MODULES = 4;
export const QR_TEXT = 'passbook-calibration';
export const QR_DOTS = [9, 10, 12] as const;

export type CalibrationSize = 'cr80' | 'cr80p';
export const PAGE_MM: Record<CalibrationSize, { w: number; h: number }> = {
  cr80: { w: 85.6, h: 54 },
  cr80p: { w: 54, h: 85.6 },
};

/** A symbol: its top-left corner in whole dots from the page's top-left, and its dots per module. */
export interface QrSlot {
  dots: (typeof QR_DOTS)[number];
  x: number;
  y: number;
  /** The label's top, in mm. */
  labelY: number;
}

export interface CalibrationLayout {
  page: { w: number; h: number };
  punch: Box;
  qr: QrSlot[];
  black: Box;
  dark: Box;
  title: { x: number; y: number };
}

const dots = (mm: number) => Math.round(mm / DOT_MM);
const symbolDots = (d: number) => d * QR_MODULES;
/** The empty margin a symbol needs on every side, in mm (4 modules, as the print code draws it). */
export const quietMm = (d: number) => QUIET_MODULES * d * DOT_MM;
const slot = (d: QrSlot['dots'], xMm: number, yMm: number): QrSlot => ({
  dots: d,
  x: dots(xMm),
  y: dots(yMm),
  labelY: yMm + symbolDots(d) * DOT_MM + quietMm(d) + 0.3,
});

/**
 * Where everything sits, in mm and whole dots. Landscape hangs from its long edge, portrait from a short one.
 * Every symbol keeps its quiet zone clear of the punch box, the other symbols, the patches and the labels. The
 * safe-zone outline may lie in the quiet zone of a symbol at the card's side: it marks the edge, and the page
 * is too narrow to clear it as well.
 */
export function calibrationLayout(size: CalibrationSize): CalibrationLayout {
  const page = PAGE_MM[size];
  const punch = { x: (page.w - PUNCH_MM.w) / 2, y: 0, w: PUNCH_MM.w, h: PUNCH_MM.h };
  const width = (d: number) => symbolDots(d) * DOT_MM;
  const top = (d: number) => punch.h + quietMm(d);
  /** The next symbol's left edge: the gap is the larger of the two quiet zones. */
  const after = (x: number, d: number, next: number) =>
    x + width(d) + Math.max(quietMm(d), quietMm(next));
  if (size === 'cr80') {
    const x10 = after(4, 9, 10);
    const x12 = after(x10, 10, 12);
    return {
      page,
      punch,
      qr: [slot(9, 4, top(9)), slot(10, x10, top(10)), slot(12, x12, top(12))],
      black: { x: 4, y: 45, w: 20, h: 5.5 },
      dark: { x: 24, y: 45, w: 20, h: 5.5 },
      title: { x: 4, y: 5 },
    };
  }
  const x10 = after(4, 9, 10);
  const y12 = top(10) + width(10) + quietMm(10) + 3.6 + quietMm(12);
  return {
    page,
    punch,
    qr: [slot(9, 4, top(9)), slot(10, x10, top(10)), slot(12, 4, y12)],
    black: { x: 34, y: y12, w: 16, h: 12.5 },
    dark: { x: 34, y: y12 + 12.5, w: 16, h: 12.5 },
    title: { x: 30, y: 79.5 },
  };
}
