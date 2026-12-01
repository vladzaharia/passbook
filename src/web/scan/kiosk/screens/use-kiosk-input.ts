import { type RefObject, useEffect, useRef } from 'react';
import { createCamera } from '../../camera/controller.ts';
import { normalizeRead } from '../../input/normalize.ts';
import type { RawRead } from '../../input/types.ts';
import { createWebNfcSource } from '../../input/web-nfc-source.ts';
import { createWedgeSource, WedgeFields } from '../../input/wedge-source.ts';
import {
  acceptedIgnore,
  addIgnore,
  findIgnore,
  pruneIgnore,
  refusedIgnore,
} from '../../machine/ignore.ts';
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

/**
 * Wires the camera preview, HID wedge and Web NFC into `controller.read` while `active`, and holds the
 * screen awake for as long as the stage is mounted. A code is ignored until it has been out of sight
 * for the handheld's window (longer after a refusal, `refused`), so a pass held up never fires twice.
 */
export function useKioskInput(
  controller: Pick<KioskController, 'read'>,
  video: RefObject<HTMLVideoElement | null>,
  active: boolean,
  onCamera: (status: CameraStatus) => void,
  refused = false,
) {
  const wasRefused = useRef(refused);
  wasRefused.current = refused;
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
      // Every sighting re-arms the window, so only a code that left the frame counts again.
      const seen = findIgnore(ignore.current, sig, now);
      ignore.current = addIgnore(
        ignore.current,
        seen && wasRefused.current ? refusedIgnore(sig, now, '') : acceptedIgnore(sig, now),
      );
      if (!seen) controller.read(code, method);
    };
    // A kiosk faces the guest: the front lens, unlike a staff device.
    const camera = createCamera(() => video.current, FORMATS, feed, onCamera, { facing: 'user' });
    const wedge = createWedgeSource({ clock, fields: new WedgeFields(), eventTime: true });
    const stopWedge = wedge.start(feed);
    const nfc = createWebNfcSource();
    const stopNfc = nfc.start(feed);
    const arm = () => void nfc.arm();
    const show = () => {
      if (document.visibilityState === 'hidden') {
        camera.stop();
      } else {
        camera.start();
      }
    };
    camera.start();
    document.addEventListener('visibilitychange', show);
    window.addEventListener('pointerdown', arm, { once: true });
    return () => {
      document.removeEventListener('visibilitychange', show);
      window.removeEventListener('pointerdown', arm);
      stopWedge();
      stopNfc();
      camera.stop();
    };
  }, [controller, video, active, onCamera]);

  // The screen stays awake in every state, closed, paused and offline included.
  useEffect(() => {
    const wake = createWakeLock(() => undefined);
    const show = () => (document.visibilityState === 'hidden' ? wake.release() : wake.request());
    wake.request();
    document.addEventListener('visibilitychange', show);
    return () => {
      document.removeEventListener('visibilitychange', show);
      wake.release();
    };
  }, []);
}
