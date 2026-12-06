import { useSyncExternalStore } from 'react';
import { CONSOLE_MIN_WIDTH } from '../../../shared/scan-surfaces.ts';

/** The result pane's width in CSS px; `result-pane.css` carries the same two numbers. */
export const PANE_WIDTH = 400;
export const PANE_WIDTH_WIDE = 440;
/** From this viewport width the pane grows from 400 to 440. */
export const PANE_WIDE_FROM = 1180;
/** At or under this height the layout is short: smaller reticle and type, one Recent row. */
export const SHORT_MAX_HEIGHT = 500;

export function paneWidthFor(viewportWidth: number): number | null {
  if (viewportWidth < CONSOLE_MIN_WIDTH) return null;
  return viewportWidth >= PANE_WIDE_FROM ? PANE_WIDTH_WIDE : PANE_WIDTH;
}

export function isShort(viewportWidth: number, viewportHeight: number): boolean {
  return viewportWidth >= CONSOLE_MIN_WIDTH && viewportHeight <= SHORT_MAX_HEIGHT;
}

const query = () => window.matchMedia(`(min-width: ${CONSOLE_MIN_WIDTH}px)`);

function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const mq = query();
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

const snapshot = () => typeof window.matchMedia === 'function' && query().matches;

/** True from the console floor up: the result is a side pane there, a bottom sheet below. */
export function useWideLayout(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
