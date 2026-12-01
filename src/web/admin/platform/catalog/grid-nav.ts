import { type KeyboardEvent, type RefObject, useCallback, useState } from 'react';

export type NavRowKind = 'area' | 'row';

export interface GridPos {
  r: number;
  c: number;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Where a key moves the focus. An area row has one stop (its toggle) at column 0. */
export function moveFocus(
  pos: GridPos,
  key: string,
  rows: readonly NavRowKind[],
  cols: number,
  ctrl = false,
): GridPos {
  const last = rows.length - 1;
  const land = (r: number, c: number): GridPos =>
    rows[r] === 'area' ? { r, c: 0 } : { r, c: clamp(c, 0, cols - 1) };
  switch (key) {
    case 'ArrowDown':
      return land(clamp(pos.r + 1, 0, last), pos.c);
    case 'ArrowUp':
      return land(clamp(pos.r - 1, 0, last), pos.c);
    case 'ArrowRight':
      return land(pos.r, pos.c + 1);
    case 'ArrowLeft':
      return land(pos.r, pos.c - 1);
    case 'Home':
      return ctrl ? land(0, 0) : land(pos.r, 0);
    case 'End':
      return ctrl ? land(last, cols - 1) : land(pos.r, cols - 1);
    case 'PageDown':
      return land(clamp(pos.r + 5, 0, last), pos.c);
    case 'PageUp':
      return land(clamp(pos.r - 5, 0, last), pos.c);
    default:
      return pos;
  }
}

const NAV_KEYS = new Set([
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageDown',
  'PageUp',
]);

/**
 * Roving tabindex over the visible rows: one stop in the tab order, arrows move. `rows` is the visible
 * row kinds in order; a collapsed area drops its rows, so the stop is clamped back into range.
 */
export function useGridNav(
  gridRef: RefObject<HTMLElement | null>,
  rows: readonly NavRowKind[],
  cols: number,
) {
  const [pos, setPos] = useState<GridPos>({ r: 0, c: 0 });
  const at: GridPos =
    rows.length === 0
      ? { r: 0, c: 0 }
      : rows[pos.r] === undefined
        ? {
            r: rows.length - 1,
            c: rows[rows.length - 1] === 'area' ? 0 : clamp(pos.c, 0, cols - 1),
          }
        : rows[pos.r] === 'area'
          ? { r: pos.r, c: 0 }
          : { r: pos.r, c: clamp(pos.c, 0, cols - 1) };

  const focusAt = useCallback(
    (p: GridPos) => {
      setPos(p);
      gridRef.current?.querySelector<HTMLElement>(`[data-pos="${p.r}:${p.c}"]`)?.focus();
    },
    [gridRef],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    // Keys in the editor popover bubble through the portal; only a cell button navigates.
    if (el.dataset.pos === undefined || !NAV_KEYS.has(e.key)) return;
    e.preventDefault();
    const [r = 0, c = 0] = el.dataset.pos.split(':').map(Number);
    focusAt(moveFocus({ r, c }, e.key, rows, cols, e.ctrlKey || e.metaKey));
  };

  /** Props for the stop at (r, c). */
  const stop = (r: number, c: number) => ({
    'data-pos': `${r}:${c}`,
    tabIndex: at.r === r && at.c === c ? 0 : -1,
    onFocus: () => setPos({ r, c }),
  });

  return { onKeyDown, stop };
}
