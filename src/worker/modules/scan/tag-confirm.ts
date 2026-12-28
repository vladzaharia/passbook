import { TAG_CONFIRM_FLAG } from '../../../shared/copy/tags.ts';
import { candidateTypeFit, sessionTakesType } from '../nfc/policy.ts';
import type { ScanActor } from './guard.ts';
import { pickFor } from './pick-action.ts';
import type { Candidate } from './repo-lookup.ts';
import type { Found } from './resolve.ts';
import type { Waive } from './resolve-policy.ts';
import { ROLE_RANK } from './rules.ts';
import type { TagAction } from './tag-authority.ts';

/** The tag's type, in the session's types and fitting the candidate's template and uses. */
export const tagTypeHolds = (actor: ScanActor, c: Candidate): boolean => {
  const type = actor.tag?.type ?? null;
  return sessionTakesType(actor.settings.tags?.types, type) && candidateTypeFit(c, type) === 'ok';
};

export function tagAction(actor: ScanActor, found: Found, request: TagAction) {
  const action = pickFor(actor, found, request);
  return action === 'choose' && request.choosing && found.scan.actions.length === 1
    ? found.scan.actions[0]
    : action;
}

// A repeatable check-in may still need a staff check. Ranking it with single-use
// benefits would let a confirmed ticket pin override a valid membership.
export function reusableAdmission(found: Found, action: ReturnType<typeof tagAction>) {
  const entry =
    action === 'choose' && found.scan.actions.length === 1 ? found.scan.actions[0] : action;
  if (!entry || entry === 'choose' || entry.kind !== 'check_in' || found.access?.limit != null)
    return false;
  if (
    found.passJson.eventTicket &&
    found.checkInRules?.mode !== 'unlimited' &&
    found.scan.checkIn?.mode !== 'unlimited'
  )
    return false;
  return !!found.access || entry.repeat === 'always' || entry.repeat === 'daily';
}

export function requiresTagConfirmation(
  actor: ScanActor,
  found: Found,
  action: ReturnType<typeof tagAction>,
) {
  return (
    !!action &&
    (action === 'choose' ||
      action.kind !== 'check_in' ||
      action.confirm ||
      found.access?.limit != null ||
      !!found.passJson.eventTicket ||
      !!found.admission?.event ||
      (!!actor.event && action.repeat === 'once'))
  );
}

/**
 * The check a tap still needs before it lets someone in (design 2.1): `staff` is a Desk confirming with the
 * card on screen, so a Door cannot confirm its own scan; `manager` is a Manager's PIN, or a Manager at the
 * scanner. Null once it is done or when the tag asks nothing.
 */
export function tagCheck(
  actor: ScanActor,
  waive: Waive,
  found: Found,
): { kind: 'staff' | 'manager'; flag: string } | null {
  const tag = actor.tag;
  if (!tag) return null;
  let confirm = tag.confirm ?? 'none';
  if (
    confirm === 'none' &&
    tag.soleAction &&
    requiresTagConfirmation(actor, found, tagAction(actor, found, tag.soleAction))
  )
    confirm = 'staff';
  if (confirm === 'none') return null;
  const flag = TAG_CONFIRM_FLAG[tag.assurance];
  if (confirm === 'staff')
    return (waive.confirmed || waive.tagConfirmed) &&
      actor.role !== null &&
      ROLE_RANK[actor.role] >= ROLE_RANK.desk
      ? null
      : { kind: 'staff', flag };
  return waive.approved || actor.role === 'manager' ? null : { kind: 'manager', flag };
}
