import { useEffect, useRef, useState } from 'react';
import { Button } from '../../ui/button.tsx';
import { createCamera } from '../camera/controller.ts';
import type { CameraStatus } from '../machine/types.ts';
import { UI_COPY } from '../ui/copy.ts';
import { parsePairQr } from './pair-qr.ts';

const STATE_LINE: Partial<Record<CameraStatus, string>> = {
  blocked: UI_COPY.pairCameraBlocked,
  unavailable: UI_COPY.pairCameraNone,
  decoder_failed: UI_COPY.pairCameraNone,
};

/** The camera for a pairing QR. A read that is not a pairing code is noted and scanning goes on. */
export function PairScan({
  onCode,
  onCancel,
}: {
  onCode: (code: string) => void;
  onCancel: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<CameraStatus>('starting');
  const [junk, setJunk] = useState(false);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const found = useRef(onCode);
  found.current = onCode;
  useEffect(() => cancelRef.current?.focus(), []);
  useEffect(() => {
    let done = false;
    const camera = createCamera(
      () => videoRef.current,
      () => ['qr'],
      (read) => {
        if (done || !read.code) return;
        const code = parsePairQr(read.code);
        if (!code) {
          setJunk(true);
          return;
        }
        done = true;
        camera.stop();
        found.current(code);
      },
      setStatus,
    );
    camera.start();
    // A hidden page must not hold the camera.
    const onVisibility = () => {
      if (done) return;
      if (document.visibilityState === 'hidden') camera.stop();
      else camera.start();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', onVisibility);
      camera.stop();
    };
  }, []);
  const failed = STATE_LINE[status];
  return (
    <div className="flex flex-col gap-4" data-testid="pair-scan" data-state={status}>
      <div className="scan-pair-frame" data-failed={failed ? '' : undefined}>
        <video ref={videoRef} muted playsInline className="scan-video" aria-hidden />
        {failed ? null : <span className="scan-pair-reticle" aria-hidden />}
        {failed ? (
          <p className="scan-pair-note" role="alert">
            {failed}
          </p>
        ) : null}
      </div>
      <p className="scan-card-line scan-pair-line text-center" role="status" aria-live="polite">
        {failed ? '' : junk ? UI_COPY.pairNotCode : status === 'starting' ? UI_COPY.starting : ''}
      </p>
      <Button
        ref={cancelRef}
        type="button"
        variant="secondary"
        size="lg"
        className="w-full"
        onClick={onCancel}
      >
        {UI_COPY.pairType}
      </Button>
    </div>
  );
}
