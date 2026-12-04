import { type RefObject, useEffect, useMemo } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { createCamera } from '../camera/controller.ts';
import { createInputClaims, type InputClaims } from '../input/claim.ts';
import type { CodeFormat, RawRead } from '../input/types.ts';
import { createWebNfcSource } from '../input/web-nfc-source.ts';
import { createWedgeSource, WedgeFields } from '../input/wedge-source.ts';
import type { CameraStatus } from '../machine/types.ts';
import { cameraDisabledFor } from '../platform/camera-disabled.ts';

export const badgeClock = {
  now: () => Date.now(),
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

let seq = 0;
const ids = { id: () => `badge-${Date.now().toString(36)}-${(seq++).toString(36)}` };

/** The sign-in sheet's own claims: no runtime runs before someone signs in. Disposed on unmount. */
export function useSignInClaims(): InputClaims {
  const claims = useMemo(
    () => createInputClaims({ origins: [location.origin], clock: badgeClock, ids }),
    [],
  );
  useEffect(() => () => claims.dispose(), [claims]);
  return claims;
}

/**
 * While `active`, the back camera, a keyboard wedge and Web NFC feed `claims.route`. The wedge skips
 * `[data-secret-input]`, so a PIN keyed on a hardware keyboard is never a read. Native and external
 * readers are not wired before sign-in.
 */
export function useBadgeInput(
  claims: InputClaims,
  session: ScanSession,
  video: RefObject<HTMLVideoElement | null>,
  active: boolean,
  onCamera: (status: CameraStatus) => void,
) {
  const noCamera = cameraDisabledFor(session, session.scanner);
  const formats = session.formats;
  useEffect(() => {
    if (!active) return;
    const feed = (raw: RawRead) => void claims.route(raw);
    const fmt = (): CodeFormat[] => (formats.length ? formats : ['qr']);
    const camera = noCamera ? null : createCamera(() => video.current, fmt, feed, onCamera);
    const stopWedge = createWedgeSource({
      clock: badgeClock,
      fields: new WedgeFields(),
      eventTime: true,
    }).start(feed);
    const nfc = createWebNfcSource();
    const stopNfc = nfc.start(feed);
    // Web NFC needs a user gesture: the tap that opened the tray usually still counts; a tap re-arms.
    const arm = () => void nfc.arm();
    arm();
    window.addEventListener('pointerdown', arm);
    const show = () => {
      if (document.visibilityState === 'hidden') camera?.stop();
      else camera?.start();
    };
    camera?.start();
    document.addEventListener('visibilitychange', show);
    return () => {
      document.removeEventListener('visibilitychange', show);
      window.removeEventListener('pointerdown', arm);
      stopWedge();
      stopNfc();
      camera?.stop();
    };
  }, [claims, video, active, noCamera, formats, onCamera]);
}
