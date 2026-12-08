import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { createCamera } from '../camera/controller.ts';
import type { RawRead } from '../input/types.ts';
import type { ScanEvent, ScanState } from '../machine/types.ts';
import { consoleCamera } from './console-camera.ts';

/** The page camera, wrapped for the console: decodes into `emit`, reports its status to the store. */
export function createScanCamera(deps: {
  video: () => HTMLVideoElement | null;
  session: () => ScanSession;
  store: () => { getSnapshot(): { state: ScanState }; dispatch(event: ScanEvent): void };
  emit(read: RawRead): void;
}) {
  return consoleCamera(
    createCamera(
      deps.video,
      () => (deps.session().formats.length ? deps.session().formats : ['qr']),
      deps.emit,
      (s) => deps.store().dispatch({ type: 'camera', status: s }),
    ),
    {
      session: deps.session,
      state: () => deps.store().getSnapshot().state,
      dispatch: (event) => deps.store().dispatch(event),
    },
  );
}
