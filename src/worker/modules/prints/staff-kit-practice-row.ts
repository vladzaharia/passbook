import type { PaperDrawing } from '../../../web/paper/drawing.ts';

/** A practice code and the label printed under it. */
export interface RowCode {
  drawing: PaperDrawing;
  label: string;
  /** The pass code printed under a code that will not scan, to type instead. */
  caption?: string;
}
