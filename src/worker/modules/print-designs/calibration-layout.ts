import type { Box } from '../prints/pdf-kit.ts';

/** One dot of the 300 dpi card raster, in mm. */
export const DOT_MM = 25.4 / 300;
export const SAFE_MM = 3;
export const EDGE_TICK_MM = 1;
export const PUNCH_MM = { w: 25, h: 13 };
/** A 25-module symbol, like the print code. */
export const QR_MODULES = 25;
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
const slot = (d: QrSlot['dots'], xMm: number, yMm: number): QrSlot => ({
  dots: d,
  x: dots(xMm),
  y: dots(yMm),
  labelY: yMm + symbolDots(d) * DOT_MM + 0.8,
});

/** Where everything sits, in mm and whole dots. Landscape hangs from its long edge, portrait from a short one. */
export function calibrationLayout(size: CalibrationSize): CalibrationLayout {
  const page = PAGE_MM[size];
  const punch = { x: (page.w - PUNCH_MM.w) / 2, y: 0, w: PUNCH_MM.w, h: PUNCH_MM.h };
  const gap = 3;
  const width = (d: number) => symbolDots(d) * DOT_MM;
  if (size === 'cr80') {
    const x9 = 4;
    const x10 = x9 + width(9) + gap;
    const x12 = x10 + width(10) + gap;
    return {
      page,
      punch,
      qr: [slot(9, x9, 14), slot(10, x10, 14), slot(12, x12, 14)],
      black: { x: 4, y: 44, w: 20, h: 6 },
      dark: { x: 24, y: 44, w: 20, h: 6 },
      title: { x: 48, y: 46 },
    };
  }
  const x10 = 4 + width(9) + gap;
  const y12 = 14 + width(10) + 6;
  return {
    page,
    punch,
    qr: [slot(9, 4, 14), slot(10, x10, 14), slot(12, 4, y12)],
    black: { x: 32, y: y12, w: 18, h: 12.5 },
    dark: { x: 32, y: y12 + 12.5, w: 18, h: 12.5 },
    title: { x: 4, y: 77 },
  };
}
