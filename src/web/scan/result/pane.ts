import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { CONSOLE_MIN_WIDTH } from '../../../shared/scan-surfaces.ts';

/** The camera keeps room for the reticle and controls when the result sits beside it. */
export const CAMERA_MIN_WIDTH = 320;
export const PANE_WIDTH = 400;
export const PANE_WIDTH_WIDE = 440;
/** From this viewport width the pane grows from 400 to 440. */
export const PANE_WIDE_FROM = 1180;
/** At or under this height the layout is short: smaller reticle and type, one Recent row. `scan-short.css` carries the same number; a test holds them equal. */
export const SHORT_MAX_HEIGHT = 500;

export function paneWidthFor(viewportWidth: number): number | null {
  if (viewportWidth < CONSOLE_MIN_WIDTH) return null;
  if (viewportWidth >= PANE_WIDE_FROM) return PANE_WIDTH_WIDE;
  return Math.min(PANE_WIDTH, viewportWidth - CAMERA_MIN_WIDTH);
}

/** The window the scanner is drawn in. A portal into a frame runs here but shows there. */
export const PaneWindow = createContext<Window | null>(null);

const query = (win: Window) =>
  typeof win.matchMedia === 'function'
    ? win.matchMedia(`(min-width: ${CONSOLE_MIN_WIDTH}px)`)
    : null;

/** True from the console floor up: the result is a side pane there, a bottom sheet below. */
export function useWideLayout(): boolean {
  const win = useContext(PaneWindow) ?? window;
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mq = query(win);
      mq?.addEventListener('change', onChange);
      return () => mq?.removeEventListener('change', onChange);
    },
    [win],
  );
  return useSyncExternalStore(
    subscribe,
    () => query(win)?.matches ?? false,
    () => false,
  );
}
