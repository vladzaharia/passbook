import type { KitSize } from '../../../shared/contracts/scan-practice.ts';
import { COLORS, type TextStyle } from './pdf-kit.ts';

/** Points to millimetres: the kit is specified in points and drawn in millimetres. */
export const pt = (n: number): number => (n * 25.4) / 72;

export const KIT_PAPER_MM = {
  letter: { w: 215.9, h: 279.4 },
  legal: { w: 215.9, h: 355.6 },
  ledger: { w: 279.4, h: 431.8 },
  tabloid: { w: 279.4, h: 431.8 },
} as const;
export type KitPaperId = keyof typeof KIT_PAPER_MM;

/** 0.5 in margins, 12 columns, 12 pt gutters, a 6 pt baseline. */
export const MARGIN = 12.7;
export const GUTTER = pt(12);
export const COLUMNS = 12;

export interface Grid {
  page: { w: number; h: number };
  /** The live area. */
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  span(n: number): number;
  colX(i: number): number;
}

export function gridOf(paper: KitPaperId): Grid {
  return gridOfPage(KIT_PAPER_MM[paper]);
}

/** The same grid on any page size, for the Lobby card's half sheet. */
export function gridOfPage(page: { w: number; h: number }): Grid {
  const w = page.w - 2 * MARGIN;
  const col = (w - (COLUMNS - 1) * GUTTER) / COLUMNS;
  return {
    page,
    x: MARGIN,
    y: MARGIN,
    w,
    h: page.h - 2 * MARGIN,
    col,
    span: (n) => n * col + (n - 1) * GUTTER,
    colX: (i) => MARGIN + i * (col + GUTTER),
  };
}

/** Verdict colours, only ever on verdict tags (the app's own scan colours). */
export const VERDICT_COLORS = {
  green: '#22c55e',
  yellow: '#f59e0b',
  red: '#b91c1c',
  grey: '#334155',
} as const;
export const WHITE = COLORS.white;

export type TypeRole =
  | 'display'
  | 'title'
  | 'heading'
  | 'action'
  | 'body'
  | 'eyebrow'
  | 'caption'
  | 'footer'
  | 'code'
  | 'pin';

const SCALE: Record<
  TypeRole,
  { size: number; line: number; font: TextStyle['font']; ls?: number; upper?: boolean }
> = {
  display: { size: 44, line: 44, font: 'semibold' },
  title: { size: 24, line: 28, font: 'semibold' },
  heading: { size: 14, line: 18, font: 'semibold' },
  action: { size: 12, line: 15, font: 'semibold' },
  body: { size: 10.5, line: 14, font: 'regular' },
  eyebrow: { size: 8, line: 10, font: 'semibold', ls: 0.06, upper: true },
  caption: { size: 8.5, line: 11, font: 'regular' },
  footer: { size: 7.5, line: 9, font: 'regular' },
  code: { size: 10, line: 13, font: 'mono' },
  pin: { size: 14, line: 18, font: 'mono' },
};
const LARGE: Partial<Record<TypeRole, number>> = { action: 14, body: 12, caption: 9.5 };

/** Nothing under 7.5 pt; text under 9 pt is pure black. The large size lifts action, body and caption one step. */
export function typeStyle(
  role: TypeRole,
  size: KitSize = 'standard',
  color: string = COLORS.ink,
): TextStyle {
  const s = SCALE[role];
  const pts = size === 'large' ? (LARGE[role] ?? s.size) : s.size;
  const ink = pts < 9 ? COLORS.ink : color;
  return {
    size: pt(pts),
    font: s.font,
    color: ink,
    lh: (s.line * (pts / s.size)) / pts,
    ...(s.ls ? { ls: s.ls } : {}),
    ...(s.upper ? { upper: true } : {}),
  };
}
