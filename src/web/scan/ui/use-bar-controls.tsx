import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BAR_COPY as C } from '../../../shared/copy/scan-input-bar.ts';
import { toast } from '../../ui/toaster.tsx';
import type { TagReader } from '../assign/tag-reader.ts';
import { setReaderSheet, useReaderPaired } from '../hardware/reader-store.ts';
import { nfcOff, subscribeNfc } from '../input/nfc-preference.ts';
import type { CameraStatus } from '../machine/types.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { BarControls } from './bar-controls.tsx';
import {
  type BarControls as BarControlsOf,
  barControlsOf,
  nfcEnabled,
  planAllows,
} from './input-controls.ts';

/** The device has a camera. Assumed until the browser says otherwise, so the bar does not jump. */
export function useHasCamera(): boolean {
  const [has, setHas] = useState(true);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let live = true;
    const look = () =>
      void media.enumerateDevices().then(
        (list) => live && setHas(list.some((d) => d.kind === 'videoinput')),
        () => undefined,
      );
    look();
    media.addEventListener?.('devicechange', look);
    return () => {
      live = false;
      media.removeEventListener?.('devicechange', look);
    };
  }, []);
  return has;
}

export interface BarState {
  controls: BarControlsOf;
  /** Android: the NFC reader is on. */
  nfcOn: boolean;
  onCamera: () => void;
  onNfc: () => void;
}

/** What the bar and the camera-off stage share: which inputs work, and what the toggles do. */
export function useBarState({
  runtime,
  session,
  camera,
  reader,
  badge,
}: {
  runtime: ScanRuntime;
  session: ScanSession;
  camera: CameraStatus;
  reader: TagReader;
  /** A badge tray waits for a tap: an iPhone opens its sheet on its own. */
  badge?: { view: string } | undefined;
}): BarState {
  const hasCamera = useHasCamera();
  const paired = useReaderPaired();
  const off = useSyncExternalStore(subscribeNfc, nfcOff, () => false);
  const device = reader.kind === 'continuous' || reader.kind === 'sheet' ? reader.kind : null;
  const controls = barControlsOf({
    hasCamera,
    camera,
    nfc: { plan: planAllows(session, 'nfc'), enabled: nfcEnabled(session), device },
    reader: { paired, plan: planAllows(session, 'reader') },
    type: session.scanner?.settings.lookup ?? true,
  });
  useEffect(
    () =>
      runtime.onTagEnded((why) => {
        if (why === 'timeout') toast.info(C.toast.none);
      }),
    [runtime],
  );
  const listening = badge?.view === 'listen';
  useEffect(() => {
    if (listening && controls.nfc === 'read') runtime.readTag();
  }, [listening, controls.nfc, runtime]);
  return {
    controls,
    nfcOn: !off,
    onCamera: () => {
      if (controls.camera === 'unavailable') void runtime.camera.start();
      else runtime.setCamera(controls.camera === 'off');
    },
    onNfc: () => {
      if (controls.nfc === 'read') {
        runtime.readTag();
        return;
      }
      runtime.setNfc(off);
      toast.info(off ? C.toast.on : C.toast.off);
    },
  };
}

/** The input bar's left side, wired to the runtime: camera, NFC, type and the reader chip. */
export function BarControlsHost({ bar, onType }: { bar: BarState; onType: () => void }) {
  return (
    <BarControls
      controls={bar.controls}
      nfcOn={bar.nfcOn}
      onCamera={bar.onCamera}
      onNfc={bar.onNfc}
      onType={onType}
      onReader={() => setReaderSheet(true)}
    />
  );
}
