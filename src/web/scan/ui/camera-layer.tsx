import { useEffect, useRef } from 'react';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import type { CameraStatus } from '../machine/types.ts';
import { CameraOffStage, type StageRecent } from './camera-off-stage.tsx';
import type { BarControls } from './input-controls.ts';
import './camera.css';
import './scan-direction.css';

export interface StageProps {
  controls: BarControls;
  nfcOn: boolean;
  recent?: StageRecent | null;
  onAction?: () => void;
  /** An Operator desk: with no camera it has none to turn on, so no stage stands in for it. */
  desk?: boolean;
}
const NO_INPUTS: BarControls = { camera: 'off', nfc: null, type: false, reader: false };

export function CameraLayer({
  videoRef,
  status,
  checking,
  result,
  stage,
  out = false,
}: {
  /** The door is checking people out: dashed marks, and the pill says so. */
  out?: boolean;
  videoRef: { current: HTMLVideoElement | null };
  status: CameraStatus;
  checking: boolean;
  result: boolean;
  /** What the stage shows when the camera is not live; without it, a bare "Camera off". */
  stage?: StageProps;
}) {
  const writing = stage?.controls.nfc === 'write';
  const live = status === 'live' && !writing;
  const frozen = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    const canvas = frozen.current;
    if (
      !checking ||
      !video ||
      !canvas ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    )
      return;
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    try {
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    } catch {
      // A camera switch can invalidate this optional still; fall back to the live video beneath it.
      canvas.width = 0;
      canvas.height = 0;
    }
  }, [checking, videoRef]);
  return (
    <>
      <video ref={videoRef} muted playsInline className="scan-video" aria-hidden />
      <canvas ref={frozen} className="scan-frozen-frame" hidden={!checking || !live} aria-hidden />
      <div className="scan-camera-scrim" />
      {live ? (
        <div
          className="scan-aim"
          aria-hidden={result || undefined}
          data-hidden={result || undefined}
          data-checking={checking || undefined}
          data-direction={out ? 'out' : undefined}
        >
          <div className="scan-reticle" aria-hidden>
            <i />
            <i />
            <i />
            <i />
          </div>
          {checking || out ? (
            <p className="scan-live-pill">{checking ? 'Checking…' : SCAN_HANDHELD_COPY.aimOut}</p>
          ) : null}
        </div>
      ) : stage?.desk && stage.controls.camera === null && !writing ? null : (
        <CameraOffStage
          status={status}
          controls={stage?.controls ?? NO_INPUTS}
          nfcOn={stage?.nfcOn ?? false}
          recent={stage?.recent ?? null}
          hidden={result}
          onAction={stage?.onAction}
        />
      )}
    </>
  );
}
