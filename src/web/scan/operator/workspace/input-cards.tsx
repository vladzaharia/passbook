import { Camera, X } from 'lucide-react';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { CameraLayer } from '../../ui/camera-layer.tsx';
import type { useOperator } from '../use-operator.ts';
import type { CameraControl } from './camera-dock.tsx';
import type { Readiness } from './command-field.tsx';
import { LinkedStrip } from './linked-strip.tsx';
import './input-cards.css';

const C = OPERATOR_COPY.input;
const R = OPERATOR_COPY.ready;

/** The paired reader, once set up or read in this session. The ready line lives here, not under Search. */
function ReaderCard({ readiness }: { readiness: Readiness }) {
  return (
    <section className="op-card op-reader-card" aria-label={C.reader} data-testid="op-reader">
      <h2 className="op-cap">{C.reader}</h2>
      <p className="op-ready" data-state={readiness}>
        <span className="op-ready-live">
          <span className="op-pulse" aria-hidden />
          {readiness === 'blurred' ? R.blurred : C.readerReady}
        </span>
      </p>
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
      <h2 className="op-cap">{C.camera}</h2>
      {camera.open ? (
        <div className="op-cam-window" data-testid="op-camera">
          <CameraLayer
            videoRef={videoRef}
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
  readiness,
}: {
  op: ReturnType<typeof useOperator>;
  camera: CameraControl | null;
  reader: boolean;
  readiness: Readiness;
}) {
  const own = camera?.available && op.touch;
  if (!reader && !own && !op.linked.length) return null;
  return (
    <>
      <LinkedStrip linked={op.linked} items={op.activity.items} timeZone={op.timeZone} />
      {reader ? <ReaderCard readiness={readiness} /> : null}
      {camera && own ? <CameraCard op={op} camera={camera} /> : null}
    </>
  );
}
