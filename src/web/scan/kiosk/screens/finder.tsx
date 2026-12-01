import { QrCode, Radio } from 'lucide-react';
import type { RefObject } from 'react';
import type { CameraStatus } from '../../machine/types.ts';

/** The camera finder: a square preview with corner brackets that pulse, and a chip for what it reads. */
export function Finder({
  video,
  status,
  nfc,
}: {
  video: RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  nfc: boolean;
}) {
  return (
    <div className="kiosk-finder" data-camera={status} data-testid="kiosk-finder">
      <video ref={video} muted playsInline className="kiosk-finder-video" aria-hidden />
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
