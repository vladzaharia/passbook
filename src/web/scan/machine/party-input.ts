import type { AdmissionParty } from '../../../shared/contracts/scan-parties.ts';
import { canOfferParty } from '../../../shared/scan-party-review.ts';
import type { ScanInput } from '../input/types.ts';
import type { MachineState } from './internal.ts';
import type { Loop, ScanOutcome } from './types.ts';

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

/** Only a fresh desk lookup can send the presentation to group review. */
export function reviewTagCheck(s: MachineState, o: ScanOutcome): boolean {
  const l = s.loop;
  return (
    l.s === 'checking' &&
    s.online &&
    s.posture === 'desk' &&
    s.armed === null &&
    l.input.method === 'nfc' &&
    partyInput(l.input) !== null &&
    o.kind === 'heads_up' &&
    o.partyReady === true &&
    canOfferParty(o)
  );
}
