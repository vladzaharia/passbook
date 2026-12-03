import type { NativeScannerCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { type Division, divisionFromLayout } from '../../../shared/scan-arrangement-geometry.ts';

export type Layout = NativeScannerCapabilities['layout'];

/**
 * The hinge a split layout may use: the fold must separate content, by a gap (a dual screen) or by
 * a half-opened posture. A flat foldable reports a zero-width division and gets one surface.
 */
export function duoDivision(layout: Layout | undefined): Division | null {
  if (!layout?.division || layout.posture === 'folded') return null;
  const division = divisionFromLayout(layout.division);
  if (!division) return null;
  return (division.gap ?? 0) > 0 || layout.posture === 'half-folded' ? division : null;
}

/** An unfolded or half-folded device whose fold separates shows the duo panes, not the console. */
export const duoPosture = (layout: Layout | undefined) => duoDivision(layout) !== null;

export interface Pane {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The scan pane and the operator pane, on either side of the hinge gap. */
export function panesOf(division: Division, width: number, height: number): [Pane, Pane] {
  const gap = division.gap ?? 0;
  const after = division.at + gap;
  return division.axis === 'x'
    ? [
        { x: 0, y: 0, width: division.at, height },
        { x: after, y: 0, width: Math.max(1, width - after), height },
      ]
    : [
        { x: 0, y: 0, width, height: division.at },
        { x: 0, y: after, width, height: Math.max(1, height - after) },
      ];
}
