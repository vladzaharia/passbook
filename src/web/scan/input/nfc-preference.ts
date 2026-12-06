/**
 * The person's own NFC choice on this device (Android's toggle): on unless they turned it off.
 * `native-reader.ts` reads it for every page `start`, so a reload or a visibility change keeps it.
 */
const KEY = 'passbook-scan-nfc';

let off: boolean | null = null;
const listeners = new Set<() => void>();

function store(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** True when the person turned NFC off here. */
export function nfcOff(): boolean {
  if (off === null) {
    try {
      off = store()?.getItem(KEY) === 'off';
    } catch {
      off = false;
    }
  }
  return off;
}

export function setNfcOn(on: boolean): void {
  off = !on;
  try {
    store()?.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // Unsaved: the choice holds until the page closes.
  }
  for (const fn of listeners) fn();
}

export function subscribeNfc(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Forgets the cached choice; tests only. */
export function resetNfcPreference(): void {
  off = null;
}
