import type { BridgeStep } from '../tag-job/perform-key.ts';
import type { HoldCode } from '../tag-job/runner-types.ts';

const HOLD_CODES: readonly string[] = [
  'HOLD_UNVERIFIED',
  'HOLD_UID_MISMATCH',
  'HOLD_INTENT_MISMATCH',
  'HOLD_EXPIRED',
  'SESSION_NOT_READ',
];
export const UNKNOWN_HOLD: HoldCode = 'HOLD_UNVERIFIED';

/** A hold code the shell named, or the fail-closed default. */
export const asHold = (code: unknown): HoldCode =>
  typeof code === 'string' && HOLD_CODES.includes(code) ? (code as HoldCode) : UNKNOWN_HOLD;

export const refusedUnknown = (): BridgeStep<never> => ({ type: 'refused', code: UNKNOWN_HOLD });

/** A status word that is a complete answer from the tag but not success. */
const isErrorSw = (r: string) => r.length >= 4 && !/(?:9100|9000)$/i.test(r);

/**
 * One relay answer as a step. A short batch ending in an error status word is the tag's own answer (the run
 * stops there by contract); any other short batch is a tear and keeps what answered.
 */
export function relayStep(
  responses: string[],
  sent: number,
  refused?: 'APDU_REFUSED' | 'HOLD_EXPIRED',
  lostCode?: string,
): BridgeStep<string[]> {
  const partial = responses.length ? { partial: responses } : {};
  if (lostCode) return { type: 'lost', ...partial };
  if (refused === 'HOLD_EXPIRED') return { type: 'refused', code: 'HOLD_EXPIRED', ...partial };
  // The allow-list stopped the frame: the relay failed, the tag did not move.
  if (refused) return { type: 'relay', ...partial };
  if (responses.length < sent && !isErrorSw(responses[responses.length - 1] ?? ''))
    return { type: 'lost', ...partial };
  return { type: 'ok', value: responses };
}
