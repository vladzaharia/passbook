import type { FontKey } from './pdf-fonts.ts';

export const PT = 72 / 25.4;
export const COLORS = {
  ink: '#000000',
  text: '#14171F',
  muted: '#4A5163',
  rule: '#9CA3B1',
  hair: '#C9CED8',
  wash: '#F1F3F7',
  white: '#FFFFFF',
} as const;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface TextStyle {
  /** Font size in mm. */
  size: number;
  font: FontKey;
  color: string;
  /** Letter spacing in em. */
  ls?: number;
  upper?: boolean;
  /** Line height as a multiple of the size; default 1.3 like the print page. */
  lh?: number;
}
