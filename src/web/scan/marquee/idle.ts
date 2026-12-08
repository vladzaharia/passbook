import { useEffect, useState } from 'react';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { type IdleClock, realClock } from './clock.ts';

/** Which edge of the screen faces the reader. Until the contract carries `readerEdge`, top. */
export const READER_EDGES = ['top', 'bottom', 'left', 'right', 'none'] as const;
export type ReaderEdge = (typeof READER_EDGES)[number];
export const DEFAULT_READER_EDGE: ReaderEdge = 'top';

/** What the cue teaches. Until G13 `ways` arrives: Scan, plus Tap when the device reports NFC. */
export type Way = 'scan' | 'tap';
export const waysOf = (nfc: boolean): Way[] => (nfc ? ['scan', 'tap'] : ['scan']);

/** The idle headline: the session welcome, else the fixed words (the tap line when NFC is on). */
export const welcomeOf = (nfc: boolean, welcome?: string | undefined): string =>
  welcome || (nfc ? CUSTOMER_COPY.welcomeTap : CUSTOMER_COPY.welcome);

/** No scan for this long and the idle screen settles to the dimmed attract state (directions 5). */
export const ATTRACT_MS = 10 * 60_000;
export type IdlePhase = 'live' | 'attract';

/**
 * `live` while a scan is recent, `attract` after the dwell. It only runs while `active`; a verdict sets
 * `active` false and the phase is `live` again on the same render, so a scan never waits for a wake.
 */
export function useIdlePhase(
  active: boolean,
  clock: IdleClock = realClock,
  dwellMs: number = ATTRACT_MS,
  /** A tap on the sleep page: the dwell starts again from now. */
  restart = 0,
): IdlePhase {
  const [dwelled, setDwelled] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `restart` only re-arms the dwell
  useEffect(() => {
    setDwelled(false);
    if (!active) return;
    const handle = clock.setTimeout(() => setDwelled(true), dwellMs);
    return () => clock.clearTimeout(handle);
  }, [active, clock, dwellMs, restart]);
  return active && dwelled ? 'attract' : 'live';
}
