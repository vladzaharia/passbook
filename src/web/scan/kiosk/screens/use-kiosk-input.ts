import { type RefObject, useEffect, useRef } from 'react';
import { createCamera } from '../../camera/controller.ts';
import { normalizeRead } from '../../input/normalize.ts';
import type { RawRead } from '../../input/types.ts';
import { createWebNfcSource } from '../../input/web-nfc-source.ts';
import { createWedgeSource, WedgeFields } from '../../input/wedge-source.ts';
import { acceptedIgnore, addIgnore, findIgnore, pruneIgnore } from '../../machine/ignore.ts';
import type { CameraStatus, Ignore } from '../../machine/types.ts';
import { createWakeLock } from '../../platform/wake-lock.ts';
import type { KioskController } from '../controller.ts';
import type { KioskInputMethod } from '../types.ts';

const clock = {
  now: () => Date.now(),
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

const FORMATS = () => ['qr' as const];
const METHOD: Record<string, KioskInputMethod> = { camera: 'camera', wedge: 'hid', nfc: 'nfc' };

/**
 * What a kiosk can read: a code from the camera or a keyboard wedge, or the link on an NFC tag. A tag
 * with only a UID, and any read the device itself refuses, is dropped here: the kiosk has no lookup.
 */
export function codeOf(raw: RawRead, origins: readonly string[]): string | null {
  const n = normalizeRead(raw, origins);
  if (n.local) return null;
  const code = n.code ?? n.tag?.ndef?.value;
  return code ? code : null;
}

/** Web NFC is the only NFC input wired on a kiosk today; native shell and external readers are not. */
export const nfcWired = (): boolean =>
  (globalThis as { NDEFReader?: unknown }).NDEFReader !== undefined;

/** Wires the camera preview, HID wedge and Web NFC into `controller.read`, and holds the screen awake. */
export function useKioskInput(
  controller: Pick<KioskController, 'read'>,
  video: RefObject<HTMLVideoElement | null>,
  active: boolean,
  onCamera: (status: CameraStatus) => void,
) {
  // The same-code window outlives the effect: a pass still held up does not send a second request.
  const ignore = useRef<Ignore[]>([]);
  useEffect(() => {
    if (!active) return;
    const origins = [location.origin];
    const feed = (raw: RawRead) => {
      const code = codeOf(raw, origins);
      const method = METHOD[raw.method];
      if (!code || !method) return;
      const now = clock.now();
      const sig = `c:${code}`;
      ignore.current = pruneIgnore(ignore.current, now);
      if (findIgnore(ignore.current, sig, now)) return;
      ignore.current = addIgnore(ignore.current, acceptedIgnore(sig, now));
      controller.read(code, method);
    };
    // A kiosk faces the guest: the front lens, unlike a staff device.
    const camera = createCamera(() => video.current, FORMATS, feed, onCamera, { facing: 'user' });
    const wedge = createWedgeSource({ clock, fields: new WedgeFields(), eventTime: true });
    const stopWedge = wedge.start(feed);
    const nfc = createWebNfcSource();
    const stopNfc = nfc.start(feed);
    const wake = createWakeLock(() => undefined);
    const arm = () => void nfc.arm();
    const show = () => {
      if (document.visibilityState === 'hidden') {
        camera.stop();
        wake.release();
      } else {
        camera.start();
        wake.request();
      }
    };
    camera.start();
    wake.request();
    document.addEventListener('visibilitychange', show);
    window.addEventListener('pointerdown', arm, { once: true });
    return () => {
      document.removeEventListener('visibilitychange', show);
      window.removeEventListener('pointerdown', arm);
      stopWedge();
      stopNfc();
      camera.stop();
      wake.release();
    };
  }, [controller, video, active, onCamera]);
}
