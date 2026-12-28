import type { Check } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { planAdmission } from './admission.ts';
import { eventAcceptsPass, narrowToPass } from './admits.ts';
import { policyActor } from './dto.ts';
import { partyAction } from './party-action.ts';
import type { Approval } from './repo-party-admission.ts';
import {
  expiredGuest,
  guestPolicyChecks,
  partyGuestCandidates,
} from './repo-party-guest-policy.ts';
import { foundOf } from './resolve.ts';
import { activeFlags } from './resolve-active-flags.ts';
import { windowStop } from './resolve-policy.ts';
import { scanPolicy } from './rules.ts';

/** An approved ticket replaces the second presentation. It still needs its own admission decision. */
export async function checkPartyGuests(
  ctx: ServiceContext,
  actor: ScanActor,
  member: Approval,
  guests: Approval[],
): Promise<((now: number) => Check[]) | undefined | null> {
  if (!guests.length) return;
  const ids = guests.map((guest) => guest.passId);
  const rows = await partyGuestCandidates(ctx.env.DB, actor.orgId, actor.mode, ids);
  if (rows.length !== ids.length) return null;
  const tickets: Parameters<typeof guestPolicyChecks>[0] = [];
  const windows: ((now: number) => boolean)[] = [];
  for (const { candidate, rules } of rows) {
    if (!candidate || candidate.transferPending) return null;
    const scoped = narrowToPass(actor, candidate.pass, ctx.clock.now());
    if (
      !scoped.event ||
      scoped.event.id !== member.scopeId ||
      !eventAcceptsPass(scoped, scoped.event, candidate.pass)
    )
      return null;
    const found = await foundOf(ctx, candidate, scoped);
    // These guests require a separate staffed check. Never waive a flag on the sponsor's authority.
    if (!found || found.scan.access || activeFlags(found).some((flag) => flag.stop)) return null;
    const action = partyAction(found);
    if (
      !action ||
      action.confirm ||
      !scanPolicy(policyActor(scoped), { kind: 'act', minRole: action.minRole }).allow
    )
      return null;
    const { plan, reason, place } = await planAdmission(ctx, scoped, found, 'in');
    if (reason || plan.event?.id !== member.scopeId || plan.state.inside || place?.turnaround)
      return null;
    const { validFrom, validUntil } = plan.state;
    const within = (at: number) =>
      (validFrom === null || at >= validFrom) &&
      (validUntil === null || at < validUntil) &&
      !windowStop(scoped, found, at, {});
    if (!within(ctx.clock.now())) return null;
    windows.push(within);
    tickets.push({ candidate, rules });
  }
  const guards = guestPolicyChecks(tickets);
  return (at) => (windows.every((within) => within(at)) ? guards : [expiredGuest()]);
}
