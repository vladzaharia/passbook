import { useEffect, useRef, useState } from 'react';
import { TAG_EXTRA_COPY } from '../assign/copy.ts';
import type { InputClaims } from '../input/claim.ts';
import { connectNativeReader } from '../input/native-reader.ts';
import { getNativeCapabilities, setNativeCapabilities } from '../platform/native-capabilities.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import { createReaderRuntime } from '../platform/reader-runtime.ts';

export interface BadgeNative {
  /** The app reads NFC: continuously (Android) or one sheet per read (iOS). */
  nfc: boolean;
}

/**
 * The app's readers before sign-in (an iPhone's NFC sheet opens by itself): an attached barcode reader and NFC deliver to `claims.route`,
 * the same as on the door. A read no sheet takes is answered as an error. Off in a browser.
 * External NFC readers (`nfcReaders`) attach to a reader source that feeds `claims.route` while
 * `active`, so a card read through `readTag` reaches the sheet as the same tag read, SUN fields
 * included (Secure grades `medium`, Basic `low`).
 */
export function useBadgeNative(claims: InputClaims, active: boolean, role?: string): BadgeNative {
  const [caps, setCaps] = useState({ nfc: false, oneShot: false });
  const reader = useRef<ReturnType<typeof connectNativeReader>>(null);
  const source = useRef<ReturnType<typeof createReaderRuntime>['source']>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const roleRef = useRef(role);
  roleRef.current = role;
  useEffect(() => {
    let native: ReturnType<typeof connectNativeReader> = null;
    const readers = createReaderRuntime({
      clock: { now: () => Date.now() },
      role: () => roleRef.current,
      // The sheet has no reader toast: log the code and the person presents the card again.
      notice: () => logNativeCode('scan.badge_reader_error'),
      externalReady: () => native?.readers?.externalReady() ?? false,
    });
    native = connectNativeReader({
      read: (raw) => (claims.route(raw) ? { drop: 'closed' } : { error: true }),
      cancelled: () => undefined,
      unsupported: () => undefined,
      readers: readers.native,
      advertiseReaders: readers.native.advertise,
      capabilities(value) {
        void setNativeCapabilities(value).then(() => {
          const nfc = getNativeCapabilities()?.nfc;
          const on = nfc?.available === true;
          const continuous = on && nfc?.continuous === true && nfc.formats.includes('tag-uid');
          native?.setTagReading(continuous);
          if (activeRef.current) native?.start();
          setCaps({ nfc: on, oneShot: on && !continuous });
        });
      },
    });
    reader.current = native;
    source.current = readers.source;
    return () => {
      native?.dispose();
      reader.current = null;
      source.current = null;
    };
  }, [claims]);
  useEffect(() => {
    const native = reader.current;
    if (!native) return;
    if (active) native.start();
    else native.stop();
    if (!active) return;
    // A card is read only while the sheet listens: the source drops cards when stopped.
    return source.current?.start((raw) => void claims.route(raw));
  }, [active, claims]);
  // iOS reads one sheet at a time: it opens when sign-in starts listening, and never re-arms itself.
  useEffect(() => {
    if (active && caps.oneShot) void reader.current?.tagRead(TAG_EXTRA_COPY.tapToReadPrompt);
  }, [active, caps.oneShot]);
  return { nfc: caps.nfc };
}
