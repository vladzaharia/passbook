import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanEvent, ScanState } from '../machine/types.ts';
import { cameraOnTapOnly } from './camera-disabled.ts';

/**
 * A device switched to the console closes its camera; switched away, it opens it as a Start would,
 * unless the loop is paused or blocked.
 */
export function consoleCameraTurn(
  was: ScanSession,
  next: ScanSession,
  state: Pick<ScanState, 'started' | 'camera' | 'loop' | 'block'>,
): 'start' | 'stop' | null {
  if (cameraOnTapOnly(was) === cameraOnTapOnly(next) || state.camera === 'disabled') return null;
  if (cameraOnTapOnly(next)) return 'stop';
  return state.started && !state.block && state.loop.s !== 'paused' ? 'start' : null;
}

/**
 * The camera the machine and the runtime drive. On the console its start does nothing until the
 * Camera tap opens it, so a Start, a resume, a read or a settings change never lights it.
 */
export function consoleCamera<T extends { start(): void; stop(): void }>(
  raw: T,
  deps: {
    session: () => ScanSession;
    state: () => ScanState;
    dispatch: (event: ScanEvent) => void;
  },
) {
  let tapped = false;
  const settle = () => {
    const status = deps.state().camera;
    if (status === 'live' || status === 'starting')
      deps.dispatch({ type: 'camera', status: 'off' });
  };
  return {
    camera: {
      ...raw,
      start: () => {
        if (tapped || !cameraOnTapOnly(deps.session())) raw.start();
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
    /** After a session change. `request` is the wake lock a Start would take. */
    turn(was: ScanSession, request: () => void) {
      const turn = consoleCameraTurn(was, deps.session(), deps.state());
      if (!turn) return;
      tapped = false;
      raw.stop();
      settle();
      if (turn === 'start') {
        request();
        raw.start();
      }
    },
  };
}
