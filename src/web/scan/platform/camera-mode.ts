import { decodeActive } from '../machine/derive.ts';
import type { ScanEvent, ScanState } from '../machine/types.ts';

/** Reflects whether the device may use a camera on the machine and the running camera. */
export function createCameraMode(deps: {
  disabled(): boolean;
  state(): ScanState;
  dispatch(event: ScanEvent): void;
  camera: { start(): void; stop(): void };
}) {
  return () => {
    const current = deps.state();
    if (deps.disabled()) {
      if (current.camera !== 'disabled') {
        deps.camera.stop();
        deps.dispatch({ type: 'camera', status: 'disabled' });
      }
    } else if (current.camera === 'disabled') {
      deps.dispatch({ type: 'camera', status: 'off' });
      if (current.started) deps.camera.start();
    }
  };
}

/** Keep initialization progressing while session or count updates arrive before the first frame. */
export function driveCamera(
  camera: { resume(): void; pause(): void; stop(): void },
  s: ScanState,
): void {
  const warming =
    s.camera === 'starting' && decodeActive({ ...s, camera: 'live' }, !document.hidden);
  if (warming || decodeActive(s, !document.hidden)) camera.resume();
  else camera.pause();
  if (s.block) camera.stop();
}
