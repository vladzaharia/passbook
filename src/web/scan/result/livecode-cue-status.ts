import type { LiveCodeCueStatus } from '../../../shared/copy/scan-livecode-cue.ts';
import { LIVE_CODE_CUE_COPY } from '../../../shared/copy/scan-livecode-cue.ts';
import type { ScanOutcome } from '../machine/types.ts';

export type CueOutcome = {
  liveCode?: ScanOutcome['liveCode'];
  reason?: ScanOutcome['reason'] | string;
};

/** Reasons that mean the door had no server: only these earn the offline wording. */
const OFFLINE_REASONS: ReadonlySet<string> = new Set([
  'saved_offline',
  'offline_decide',
  'network',
]);

/**
 * What the cue shows, from `outcome.liveCode` and the reason code only (never `credential`).
 * No `liveCode`, no cue. A failed LiveCode read keeps its own word whatever the fact says.
 */
export function cueStatus(o: CueOutcome): LiveCodeCueStatus | null {
  if (!o.liveCode) return null;
  if (o.reason === 'code_expired' || o.reason === 'expired') return 'expired';
  if (o.reason === 'rolling_static') return 'expected';
  if (o.reason === 'rolling_failed') return 'refused';
  if (o.liveCode === 'verified') return 'verified';
  if (o.liveCode === 'unverified')
    return OFFLINE_REASONS.has(o.reason ?? '') ? 'offline' : 'unverified';
  return 'other';
}

/** The words, wordmark first; `other` has the status alone. */
export function cueWords(status: LiveCodeCueStatus): { word: string | null; text: string } {
  if (status === 'other') return { word: null, text: LIVE_CODE_CUE_COPY.other };
  return { word: LIVE_CODE_CUE_COPY.word, text: LIVE_CODE_CUE_COPY.status[status] };
}
