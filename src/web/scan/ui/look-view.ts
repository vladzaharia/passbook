import { FRESH_IDENTIFY, type IdentifyState, modeOf } from '../machine/identify-state.ts';
import type { ScanState } from '../machine/types.ts';

/** The machine's Look up state; absent means check-in. */
export const lookOf = (s: ScanState): IdentifyState =>
  (s as { identify?: IdentifyState }).identify ?? FRESH_IDENTIFY;
/** The device may use Look up: the toggle shows only then. */
export const canLook = (s: ScanState): boolean => Boolean(lookOf(s).access?.allowed);
/** Look up is the mode scans read in. */
export const inLook = (s: ScanState): boolean =>
  modeOf(s as { identify?: IdentifyState }) === 'identify';
