import type { AdmissionParty } from '../../../shared/contracts/scan-parties.ts';
import type { ScanInput } from '../input/types.ts';
import type { Loop } from '../machine/types.ts';

/** A review must keep the original physical read intact. Typed IDs and Wallet codes cannot stand in for a tap. */
export function partyInput(input: ScanInput): AdmissionParty['input'] | null {
  if (input.local || input.passId || input.ticketProof) return null;
  if (input.method === 'nfc' && input.tag && !input.tag.incomplete && input.code === undefined)
    return { method: 'nfc', tag: input.tag };
  if (!input.tag && input.code && (input.method === 'camera' || input.method === 'wedge'))
    return { method: input.method, code: input.code };
  return null;
}
export function canReviewParty(loop: Loop): loop is Extract<Loop, { s: 'member' }> {
  return (
    loop.s === 'member' &&
    loop.partyReady === true &&
    !loop.held &&
    !loop.locked &&
    !loop.picker &&
    !loop.band &&
    !!partyInput(loop.input)
  );
}
