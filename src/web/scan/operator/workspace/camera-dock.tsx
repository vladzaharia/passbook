import { Camera, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { CameraLayer } from '../../ui/camera-layer.tsx';
import type { useOperator } from '../use-operator.ts';

const C = OPERATOR_COPY.input;
const hasCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/**
 * The dock under the list: a Camera button that opens the shared camera over the record pane, on a
 * tap only, and closes it on the first decode.
 */
export function CameraDock({
  op,
  videoRef,
  paused,
}: {
  op: ReturnType<typeof useOperator>;
  videoRef: { current: HTMLVideoElement | null };
  paused: boolean;
}) {
  const { state, runtime, live, send } = op;
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    runtime.camera.stop();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes once, when a scan goes live
  useEffect(() => {
    if (open && live) close();
  }, [live]);
  if (!op.touch || state.camera === 'disabled' || !hasCamera()) return null;
  const pane = document.querySelector('[data-operator-record]');
  return (
    <div className="op-dock">
      <button
        type="button"
        className="op-dock-btn"
        aria-disabled={paused || undefined}
        data-disabled={paused || undefined}
        onClick={() => {
          if (paused) return;
          // The camera starts inside the tap, with its video already on the page.
          // A held verdict would keep the scan live, and the first decode could not be told apart.
          send({ t: 'close' });
          op.machine({ type: 'dismiss' });
          flushSync(() => setOpen(true));
          runtime.camera.start();
        }}
      >
        <Camera aria-hidden />
        {C.camera}
      </button>
      {open && pane
        ? createPortal(
            <div className="op-camera" data-testid="op-camera">
              <CameraLayer
                videoRef={videoRef}
                status={state.camera}
                checking={false}
                result={false}
                reader={false}
                onRetry={runtime.camera.start}
              />
              <button type="button" className="op-camera-close" onClick={close}>
                <X aria-hidden />
                {C.closeCamera}
              </button>
            </div>,
            pane,
          )
        : null}
    </div>
  );
}
