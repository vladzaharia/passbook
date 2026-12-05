import { type PointerEvent, useRef, useState } from 'react';

export type SheetDetent = 'compact' | 'expanded';
export type SheetSettle = SheetDetent | 'retract';

/** A drag farther than this (px), or faster than FLICK (px/ms), settles the sheet to another detent. */
export const SHEET_DRAG_PX = 64;
export const SHEET_FLICK = 0.5;
/** A flick must still travel this far (px): a few pixels at speed is a twitch, not a swipe. */
export const SHEET_FLICK_MIN_PX = 24;

/**
 * Where a released drag ends. Down from compact retracts the verdict (only when it may be dismissed),
 * down from expanded returns to compact, up from compact expands. Pure, so it is tested with fixed values.
 */
export function settleSheet(
  detent: SheetDetent,
  dy: number,
  ms: number,
  dismissible: boolean,
): SheetSettle {
  const v = ms > 0 ? dy / ms : 0;
  const flick = Math.abs(dy) >= SHEET_FLICK_MIN_PX;
  if (dy > SHEET_DRAG_PX || (flick && v > SHEET_FLICK)) {
    if (detent === 'expanded') return 'compact';
    return dismissible ? 'retract' : 'compact';
  }
  if (dy < -SHEET_DRAG_PX || (flick && v < -SHEET_FLICK)) return 'expanded';
  return detent;
}

/** Pointer drag on the sheet's grabber: no library, transform only. A tap toggles the detent. */
export function useSheetDetent(dismissible: boolean, onRetract?: () => void) {
  const [detent, setDetent] = useState<SheetDetent>('compact');
  const [drag, setDrag] = useState<number | null>(null);
  const from = useRef<{ y: number; t: number } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    from.current = { y: e.clientY, t: e.timeStamp };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag(0);
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!from.current) return;
    // Only a downward pull moves the sheet; an upward one changes the detent on release.
    setDrag(Math.max(0, e.clientY - from.current.y));
  };
  const end = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const start = from.current;
    from.current = null;
    setDrag(null);
    if (!start || cancelled) return;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) < 6) {
      setDetent((d) => (d === 'compact' ? 'expanded' : 'compact'));
      return;
    }
    const next = settleSheet(detent, dy, e.timeStamp - start.t, dismissible);
    if (next === 'retract') onRetract?.();
    else setDetent(next);
  };
  return {
    detent,
    setDetent,
    drag,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: PointerEvent<HTMLElement>) => end(e, false),
      onPointerCancel: (e: PointerEvent<HTMLElement>) => end(e, true),
    },
  };
}
