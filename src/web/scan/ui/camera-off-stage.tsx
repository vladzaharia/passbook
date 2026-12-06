import { Camera, CameraOff, Nfc, ScanBarcode } from 'lucide-react';
import { SCAN_BAR_COPY as C } from '../../../shared/copy/scan-input-bar.ts';
import { Button } from '../../ui/button.tsx';
import type { CameraStatus } from '../machine/types.ts';
import type { BarControls } from './input-controls.ts';
import './camera-off-stage.css';

export type StageState = 'off' | 'denied' | 'busy' | 'none' | 'starting' | 'write';

/** Which stage a camera that is not live shows. A device with no camera has nothing to turn on. */
export function stageOf(status: CameraStatus, camera: BarControls['camera']): StageState {
  if (camera === null) return 'none';
  if (status === 'starting') return 'starting';
  if (status === 'blocked') return 'denied';
  if (status === 'unavailable' || status === 'decoder_failed') return 'busy';
  return 'off';
}

/** The inputs that still work with the camera off, in the order the bar shows them. */
export function liveInputs(controls: BarControls, nfcOn: boolean): string[] {
  const found: (string | null)[] = [
    controls.reader ? C.stage.live.reader : null,
    controls.nfc === 'write'
      ? C.stage.live.nfcWrite
      : controls.nfc === 'read'
        ? C.stage.live.nfcTap
        : controls.nfc && nfcOn
          ? C.stage.live.nfc
          : null,
    controls.type ? C.stage.live.type : null,
  ];
  return found.filter((x): x is string => x !== null);
}

export interface StageRecent {
  title: string;
  meta: string;
}

/**
 * Where the camera view would be, when the camera is not live: what happened, how to fix it, and
 * what still reads. The scan is never left blank.
 */
export function CameraOffStage({
  status,
  controls,
  nfcOn,
  recent = null,
  hidden = false,
  onAction,
}: {
  status: CameraStatus;
  controls: BarControls;
  nfcOn: boolean;
  recent?: StageRecent | null;
  hidden?: boolean;
  onAction?: (() => void) | undefined;
}) {
  const state = controls.nfc === 'write' ? 'write' : stageOf(status, controls.camera);
  const words = state === 'off' || state === 'denied' || state === 'busy' ? C.stage[state] : null;
  const inputs = liveInputs(controls, nfcOn);
  const Glyph =
    state === 'write'
      ? Nfc
      : state === 'none'
        ? ScanBarcode
        : state === 'starting'
          ? Camera
          : CameraOff;
  return (
    <div
      className="scan-off-stage"
      data-testid="camera-off-stage"
      data-state={state}
      inert={hidden}
      aria-hidden={hidden || undefined}
      data-hidden={hidden || undefined}
    >
      <span className="scan-off-ring">
        <Glyph size={36} aria-hidden />
      </span>
      <p className="scan-off-title">
        {state === 'write'
          ? C.stage.write.title
          : state === 'none'
            ? C.stage.none.title
            : state === 'starting'
              ? C.stage.starting
              : words?.title}
      </p>
      {inputs.length > 0 ? (
        <p className="scan-off-inputs" data-testid="stage-inputs">
          {inputs.map((i) => (
            <span key={i}>{i}</span>
          ))}
        </p>
      ) : null}
      {words && onAction ? (
        <Button variant="primary" onClick={onAction}>
          {words.action}
        </Button>
      ) : null}
      {recent && state !== 'write' ? (
        <div className="scan-off-recent" data-testid="stage-recent">
          <b>{recent.title}</b>
          <span>{recent.meta}</span>
        </div>
      ) : null}
    </div>
  );
}
