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
  onCardCandidate?: (raw: RawRead) => void,
) {
  // The same-code window outlives the effect: a pass still held up does not send a second request.
  const ignore = useRef<Ignore[]>([]);
  // The code of the read in flight: the one a refusal answers, however many sightings came since.
  const sent = useRef<string | null>(null);
  // The verdict arrived: the code just read is ignored for the refusal window, fixed from now.
  useEffect(() => {
    const sig = sent.current;
    if (refused && sig) {
      ignore.current = addIgnore(ignore.current, refusedIgnore(sig, clock.now(), ''));
    }
  }, [refused]);
  useEffect(() => {
    if (!active) return;
    const origins = [location.origin];
    const feed = (raw: RawRead) => {
      if (onCardCandidate) {
        const tag = raw.tag;
        if (
          raw.method === 'nfc' &&
          tag?.uid &&
          !tag.uidRandom &&
          !tag.incomplete &&
          tag.source !== 'keyboard' &&
          !normalizeRead(raw, origins).local
        )
          onCardCandidate(raw);
        return;
      }
      const code = codeOf(raw, origins);
      const method = METHOD[raw.method];
      if (!code || !method) return;
      const now = clock.now();
      const sig = `c:${code}`;
      ignore.current = pruneIgnore(ignore.current, now);
      // An accepted or in-flight code slides on every sighting; a refused one keeps its fixed window.
      const seen = findIgnore(ignore.current, sig, now);
      if (seen?.why === 'refused') return;
      ignore.current = addIgnore(ignore.current, acceptedIgnore(sig, now));
      if (!seen) {
        sent.current = sig;
        controller.read(code, method);
      }
    };
    const nfc = createWebNfcSource();
    const stopNfc = nfc.start(feed);
    const arm = () => void nfc.arm();
    window.addEventListener('pointerdown', arm, { once: true });
    if (onCardCandidate) {
      return () => {
        window.removeEventListener('pointerdown', arm);
        stopNfc();
      };
    }
    // A kiosk faces the guest: the front lens, unlike a staff device.
    const camera = createCamera(() => video.current, FORMATS, feed, onCamera, { facing: 'user' });
    const wedge = createWedgeSource({ clock, fields: new WedgeFields(), eventTime: true });
    const stopWedge = wedge.start(feed);
    const show = () => {
      if (document.visibilityState === 'hidden') {
        camera.stop();
      } else {
        camera.start();
      }
    };
    camera.start();
    document.addEventListener('visibilitychange', show);
    return () => {
      document.removeEventListener('visibilitychange', show);
      window.removeEventListener('pointerdown', arm);
      stopWedge();
      stopNfc();
      camera.stop();
    };
  }, [controller, video, active, onCamera, onCardCandidate]);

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
