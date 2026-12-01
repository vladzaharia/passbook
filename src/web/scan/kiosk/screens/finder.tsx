import { QrCode, Radio } from 'lucide-react';
import { type RefObject, useCallback } from 'react';
import type { CameraStatus } from '../../machine/types.ts';

/** The camera finder: a square preview with corner brackets that pulse, and a chip for what it reads. */
export function Finder({
  video,
  park,
  status,
  nfc,
}: {
  video: HTMLVideoElement;
  /** Where the preview waits while no finder is on screen, so the camera keeps running. */
  park: RefObject<HTMLElement | null>;
  status: CameraStatus;
  nfc: boolean;
}) {
  const mount = useCallback(
    (box: HTMLDivElement | null) => {
      if (box) box.prepend(video);
      else park.current?.appendChild(video);
    },
    [video, park],
  );
  return (
    <div ref={mount} className="kiosk-finder" data-camera={status} data-testid="kiosk-finder">
      <span className="kiosk-finder-bracket" data-corner="tl" aria-hidden />
      <span className="kiosk-finder-bracket" data-corner="tr" aria-hidden />
      <span className="kiosk-finder-bracket" data-corner="bl" aria-hidden />
      <span className="kiosk-finder-bracket" data-corner="br" aria-hidden />
      <span className="kiosk-finder-chip" aria-hidden>
        {nfc ? <Radio /> : <QrCode />}
      </span>
    </div>
  );
}
