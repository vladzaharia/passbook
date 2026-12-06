import { Camera, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { CameraLayer } from '../../ui/camera-layer.tsx';
import type { useOperator } from '../use-operator.ts';

const C = OPERATOR_COPY.input;
const hasCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export interface CameraControl {
  /** Touch, a camera on the device and not switched off. */
  available: boolean;
  open: boolean;
  paused: boolean;
  start: () => void;
  close: () => void;
  videoRef: { current: HTMLVideoElement | null } | undefined;
}

/**
 * The camera's state, lifted so the dock (wide) or the field (compact) can open it. It opens on a
 * tap only, and closes on the first decode, when a record opens or when the camera goes away.
 */
export function useCamera(
  op: ReturnType<typeof useOperator>,
  videoRef: { current: HTMLVideoElement | null } | undefined,
  paused: boolean,
): CameraControl {
  const { state, runtime, live, send } = op;
  const [open, setOpen] = useState(false);
  const available = Boolean(videoRef) && op.touch && state.camera !== 'disabled' && hasCamera();
  const close = () => {
    setOpen(false);
    runtime.closeCamera();
  };
  const start = () => {
    if (paused) return;
    // The camera starts inside the tap, with its video already on the page.
    // A held verdict would keep the scan live, and the first decode could not be told apart.
    send({ t: 'close' });
    op.machine({ type: 'dismiss' });
    flushSync(() => setOpen(true));
    runtime.tapCamera();
  };
  // The camera never outlives the console: a mode flip unmounts it while open.
  useEffect(() => () => runtime.closeCamera(), [runtime]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes when a record opens or the camera goes away
  useEffect(() => {
    if (open && (op.ui.record || !available)) close();
  }, [op.ui.record, available]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes once, when a scan goes live
  useEffect(() => {
    if (open && live) close();
  }, [live]);
  return { available, open, paused, start, close, videoRef };
}

/**
 * The camera over the record pane, and in the wide tier the dock button under the list that opens it.
 */
export function CameraDock({
  op,
  camera,
  button,
}: {
  op: ReturnType<typeof useOperator>;
  camera: CameraControl;
  button: boolean;
}) {
  const { state, runtime } = op;
  if (!camera.available || !camera.videoRef) return null;
  const pane = document.querySelector('[data-operator-record]');
  return (
    <>
      {button ? (
        <div className="op-dock">
          <button
            type="button"
            className="op-dock-btn"
            aria-disabled={camera.paused || undefined}
            data-disabled={camera.paused || undefined}
            onClick={camera.start}
          >
            <Camera aria-hidden />
            {C.camera}
          </button>
        </div>
      ) : null}
      {camera.open && pane
        ? createPortal(
            <div className="op-camera" data-testid="op-camera">
              <CameraLayer
                videoRef={camera.videoRef}
                status={state.camera}
                checking={false}
                result={false}
                stage={{
                  controls: { camera: 'off', nfc: null, type: false, reader: false },
                  nfcOn: false,
                  onAction: runtime.camera.start,
                }}
              />
              <button type="button" className="op-camera-close" onClick={camera.close}>
                <X aria-hidden />
                {C.closeCamera}
              </button>
            </div>,
            pane,
          )
        : null}
    </>
  );
}
