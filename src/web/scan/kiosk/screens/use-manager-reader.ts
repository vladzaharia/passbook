import { useEffect, useRef, useState } from 'react';
import { connectNativeReader } from '../../input/native-reader.ts';
import { nfcOff } from '../../input/nfc-preference.ts';
import { normalizeRead } from '../../input/normalize.ts';
import { createReaderSource } from '../../input/reader/reader-source.ts';
import type { RawRead } from '../../input/types.ts';
import { createWebNfcSource } from '../../input/web-nfc-source.ts';
import { setNativeCapabilities } from '../../platform/native-capabilities.ts';
import { logNativeCode } from '../../platform/native-shell-log.ts';
import type { Dispatch } from './kiosk-chrome.tsx';

const nativeShell = () => Boolean((globalThis as { PassBookNative?: unknown }).PassBookNative);
export function managerReaderAvailable() {
  return !nfcOff() && (nativeShell() || createWebNfcSource().supported);
}

export function useManagerReader(active: boolean, epoch: number, dispatch: Dispatch) {
  const [available, setAvailable] = useState(false);
  const arm = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!active || !managerReaderAvailable()) return;
    let alive = true;
    let accepted = false;
    let armed = false;
    const receive = (raw: RawRead) => {
      if (!alive || !armed || accepted || nfcOff() || raw.method !== 'nfc') return;
      const tag = raw.tag;
      if (
        !tag?.uid ||
        (!tag.ndef && tag.record) ||
        tag.uidRandom ||
        tag.incomplete ||
        tag.source === 'keyboard' ||
        normalizeRead(raw, [location.origin]).local
      )
        return;
      accepted = true;
      dispatch({ type: 'managerTap', epoch, tag });
    };
    if (!nativeShell()) {
      const source = createWebNfcSource();
      const stop = source.start(receive);
      setAvailable(source.supported);
      arm.current = () => {
        if (armed) return;
        armed = true;
        void source.arm().then((result) => {
          if (alive && result !== 'on') setAvailable(false);
        });
      };
      return () => {
        alive = false;
        arm.current = null;
        stop();
      };
    }
    const readers = createReaderSource({
      clock: { now: () => Date.now() },
      role: 'kiosk',
      settings: () => ({ use: alive && !nfcOff() }),
      onError: () => logNativeCode('kiosk.manager_reader_error'),
    });
    const stop = readers.start(receive);
    let builtIn = false;
    let native: ReturnType<typeof connectNativeReader> = null;
    const ready = () => {
      if (alive) setAvailable(builtIn || native?.readers?.externalReady() === true);
    };
    native = connectNativeReader({
      read(raw) {
        receive(raw);
        return { drop: 'closed' };
      },
      cancelled: () => undefined,
      unsupported: () => {
        if (alive) setAvailable(false);
      },
      tagEnded: () => {
        if (alive) {
          armed = false;
          setAvailable(false);
        }
      },
      readers: {
        role: () => 'kiosk',
        use: () => alive && !nfcOff(),
        attach: readers.attach,
        onReaders: ready,
      },
      capabilities(value) {
        void setNativeCapabilities(value).then((caps) => {
          if (!alive) return;
          builtIn = caps?.nfc?.available === true && caps.nfc.formats.includes('tag-uid');
          ready();
        });
      },
    });
    arm.current = () => {
      if (!native || !alive || armed || nfcOff()) return;
      armed = true;
      if (native.readers?.externalReady()) return;
      if (builtIn && !native.tagRead('Tap the card')) setAvailable(false);
    };
    return () => {
      alive = false;
      arm.current = null;
      native?.tagCancel();
      native?.stop();
      native?.dispose();
      stop();
    };
  }, [active, epoch, dispatch]);
  return { available: active && available, start: () => arm.current?.() };
}
