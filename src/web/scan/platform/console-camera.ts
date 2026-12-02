import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanEvent, ScanState } from '../machine/types.ts';
import { consoleOnScreen } from './camera-disabled.ts';
import { getNativeCapabilities } from './native-capabilities.ts';

/**
 * The console coming on screen closes the camera; leaving it, the camera opens as a Start would,
 * unless the loop is not started, paused (a fold can come mid-pause) or blocked.
 */
export function consoleCameraTurn(
  was: boolean,
  now: boolean,
  state: Pick<ScanState, 'started' | 'camera' | 'loop' | 'block'>,
): 'start' | 'stop' | null {
  if (was === now || state.camera === 'disabled') return null;
  if (now) return 'stop';
  return state.started && !state.block && state.loop.s !== 'paused' ? 'start' : null;
}

/**
 * The camera the machine and the runtime drive. While the console is on screen its start and its
 * camera choice do nothing until the Camera tap opens it, so a Start, a resume, a read or a
 * settings change never lights it.
 */
export function consoleCamera<
  T extends { start(): void; stop(): void; choose(...a: never[]): void },
>(
  raw: T,
  deps: {
    session: () => ScanSession;
    state: () => ScanState;
    dispatch: (event: ScanEvent) => void;
  },
) {
  const onScreen = () => consoleOnScreen(deps.session(), getNativeCapabilities()?.layout);
  let tapped = false;
  const open = () => tapped || !onScreen();
  let shown = onScreen();
  const settle = () => {
    const status = deps.state().camera;
    if (status === 'live' || status === 'starting')
      deps.dispatch({ type: 'camera', status: 'off' });
  };
  return {
    camera: {
      ...raw,
      start: () => {
        if (open()) raw.start();
      },
      choose: (...a: Parameters<T['choose']>) => {
        if (open()) raw.choose(...a);
      },
    } as T,
    /** The console's Camera tap: the only start its camera has. */
    tap() {
      tapped = true;
      raw.start();
    },
    /** The console closes its camera: the stream stops and the state says so. */
    close() {
      if (!tapped) return;
      tapped = false;
      raw.stop();
      settle();
    },
    /** After a session change or a fold. `request` is the wake lock a Start would take. */
    turn(request: () => void) {
      const was = shown;
      shown = onScreen();
      const turn = consoleCameraTurn(was, shown, deps.state());
      if (!turn) return;
      tapped = false;
      raw.stop();
      settle();
      // A fold reported in the background waits for the visible resume to open the camera.
      if (turn === 'start' && !document.hidden) {
        request();
        raw.start();
      }
    },
  };
}
