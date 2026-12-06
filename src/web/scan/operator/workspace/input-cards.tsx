import { Camera, ScanBarcode, X } from 'lucide-react';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { CameraLayer } from '../../ui/camera-layer.tsx';
import type { useOperator } from '../use-operator.ts';
import type { CameraControl } from './camera-dock.tsx';
import './input-cards.css';

const C = OPERATOR_COPY.input;
const READER = { name: 'Reader', on: 'On' } as const;

/** The paired reader, once it has read. A chip beside nothing else: a desk with no reader never sees it. */
function ReaderCard() {
  return (
    <section className="op-card op-reader-card" aria-label={READER.name} data-testid="op-reader">
      <ScanBarcode aria-hidden />
      <span className="op-reader-name">{READER.name}</span>
      <span className="op-chip-on">{READER.on}</span>
    </section>
  );
}

/** The device's own camera: a button, then a small live window in the card. Not on compact, where the field opens it. */
function CameraCard({ op, camera }: { op: ReturnType<typeof useOperator>; camera: CameraControl }) {
  const { state, runtime } = op;
  const videoRef = camera.videoRef;
  if (!videoRef) return null;
  return (
    <section className="op-card op-dock">
      {camera.open ? (
        <div className="op-cam-window" data-testid="op-camera">
          <CameraLayer
            videoRef={videoRef}
            status={state.camera}
            checking={false}
            result={false}
            reader={false}
            onRetry={runtime.camera.start}
          />
          <button type="button" className="op-camera-close" onClick={camera.close}>
            <X aria-hidden />
            {C.closeCamera}
          </button>
        </div>
      ) : (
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
      )}
    </section>
  );
}

/** Each input appears only when it is there; with none, the Search card stands alone. */
export function InputCards({
  op,
  camera,
  reader,
  compact,
}: {
  op: ReturnType<typeof useOperator>;
  camera: CameraControl;
  reader: boolean;
  compact: boolean;
}) {
  const own = camera.available && !compact && op.touch;
  if (!reader && !own) return null;
  return (
    <>
      {reader ? <ReaderCard /> : null}
      {own ? <CameraCard op={op} camera={camera} /> : null}
    </>
  );
}
