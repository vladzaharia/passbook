import { useEffect, useRef, useState } from 'react';
import { TAG_EXTRA_COPY } from '../assign/copy.ts';
import type { InputClaims } from '../input/claim.ts';
import { connectNativeReader } from '../input/native-reader.ts';
import { getNativeCapabilities, setNativeCapabilities } from '../platform/native-capabilities.ts';

export interface BadgeNative {
  /** The app reads NFC: continuously (Android) or one sheet per read (iOS). */
  nfc: boolean;
  /** iOS: opens the app's NFC sheet for one read. Null when the app reads continuously or not at all. */
  tapToRead: (() => void) | null;
}

/**
 * The app's readers before sign-in: an attached barcode reader and NFC deliver to `claims.route`,
 * the same as on the door. A read no sheet takes is answered as an error. Off in a browser.
 */
export function useBadgeNative(claims: InputClaims, active: boolean): BadgeNative {
  const [caps, setCaps] = useState({ nfc: false, oneShot: false });
  const reader = useRef<ReturnType<typeof connectNativeReader>>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const native = connectNativeReader({
      read: (raw) => (claims.route(raw) ? { drop: 'closed' } : { error: true }),
      cancelled: () => undefined,
      unsupported: () => undefined,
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
    return () => {
      native?.dispose();
      reader.current = null;
    };
  }, [claims]);
  useEffect(() => {
    const native = reader.current;
    if (!native) return;
    if (active) native.start();
    else native.stop();
  }, [active]);
  return {
    nfc: caps.nfc,
    tapToRead: caps.oneShot
      ? () => void reader.current?.tagRead(TAG_EXTRA_COPY.tapToReadPrompt)
      : null,
  };
}
