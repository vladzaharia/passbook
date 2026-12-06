import { type RefObject, useEffect, useMemo, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { createCamera } from '../camera/controller.ts';
import type { InputClaims } from '../input/claim.ts';
import type { CodeFormat, RawRead } from '../input/types.ts';
import { createWebNfcSource } from '../input/web-nfc-source.ts';
import { createWedgeSource, WedgeFields } from '../input/wedge-source.ts';
import type { CameraStatus } from '../machine/types.ts';
import { cameraDisabledFor } from '../platform/camera-disabled.ts';
import { type ClaimsSlot, claimsOf } from '../platform/claims-slot.ts';
import { type BadgeNative, useBadgeNative } from './use-badge-native.ts';

export const badgeClock = {
  now: () => Date.now(),
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

let seq = 0;
const badgeId = () => `badge-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * The sign-in's claims. With the boot's slot they are the runtime's too, so a badge still held after
 * sign-in stays in the quiet window and never becomes a door scan. Without one, its own, disposed.
 */
export function useSignInClaims(slot?: ClaimsSlot): InputClaims {
  const own = useMemo(() => claimsOf(slot, badgeClock, badgeId), [slot]);
  useEffect(() => () => own.end(), [own]);
  return own.claims;
}

/**
 * While `active`, the back camera, a keyboard wedge, Web NFC and the app's readers (attached barcode
 * reader, NFC) feed `claims.route`. The wedge skips `[data-secret-input]`, so a PIN keyed on a
 * hardware keyboard is never a read. `nfc` is true only while some NFC source is live.
 */
export function useBadgeInput(
  claims: InputClaims,
  session: ScanSession,
  video: RefObject<HTMLVideoElement | null>,
  active: boolean,
  onCamera: (status: CameraStatus) => void,
): BadgeNative {
  const noCamera = cameraDisabledFor(session, session.scanner);
  const formats = session.formats;
  const native = useBadgeNative(claims, active, session.scanner?.deviceRole);
  const [webNfc, setWebNfc] = useState(false);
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
    let live = true;
    // Web NFC needs a user gesture: the tap that opened the tray usually still counts; a tap re-arms.
    const arm = () => {
      if (!nfc.supported) return;
      void nfc.arm().then((status) => {
        if (live) setWebNfc(status === 'on');
      });
    };
    arm();
    window.addEventListener('pointerdown', arm);
    const show = () => {
      if (document.visibilityState === 'hidden') camera?.stop();
      else camera?.start();
    };
    camera?.start();
    document.addEventListener('visibilitychange', show);
    return () => {
      live = false;
      setWebNfc(false);
      document.removeEventListener('visibilitychange', show);
      window.removeEventListener('pointerdown', arm);
      stopWedge();
      stopNfc();
      camera?.stop();
    };
  }, [claims, video, active, noCamera, formats, onCamera]);
  return { nfc: webNfc || native.nfc, tapToRead: native.tapToRead };
}
