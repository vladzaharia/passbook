import type { Grant } from '../../platform/authority.ts';
import { condCheck, exists } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type commitConditions, credentialFacts, heldReasons } from './act-check-in-facts.ts';
import type { OccupancyCommit } from './act-check-in-occupancy.ts';
import type { HeldVariant } from './act-check-in-statements.ts';
import type { ActRequest } from './act-claim.ts';
import { originOpts } from './act-origin.ts';
import type { ScanActor } from './actor.ts';
import { accessInputPin, accessZoneChecks } from './repo-access.ts';
import * as gates from './repo-gates.ts';
import type { Candidate } from './repo-lookup.ts';
import { effectiveReleaseCheck, type SpecHold } from './repo-scan-checks.ts';
import type { Found } from './resolve.ts';
import { capacityOpen, type ScanApprover, scanWriteGrant } from './scan-write-grant.ts';

type Access = NonNullable<Found['access']>;

/** The event's room is not full: a condition of the gate write, null when the claim names no event cap. */
export function capacityOf(claim: gates.GateClaim) {
  if (!claim.capacity) return null;
  return capacityOpen(
    gates.capacityFullPredicate(
      claim.orgId,
      claim.mode,
      claim.capacity.eventId,
      claim.capacity.max,
      claim.capacity.reentry,
      claim.passId,
      claim.authority.event?.unitAdmission,
    ),
  );
}

/** The check-in commit's grant: the authority checks, then the conditions the answer was read under. */
export async function openCheckInGrant(
  ctx: ServiceContext,
  authorityActor: ScanActor,
  i: {
    now: number;
    event: Parameters<typeof scanWriteGrant>[2]['event'];
    found: Found;
    req: ActRequest;
    approver: ScanApprover | null;
    specHold: SpecHold | undefined;
    access: Access | null;
    originalCandidate: Candidate | null;
    credentialRefs: Parameters<typeof scanWriteGrant>[2]['credentialRefs'];
  },
): Promise<Grant> {
  const { found, req, access } = i;
  return scanWriteGrant(ctx, authorityActor, {
    purpose: 'org_mode.scan.check_in',
    now: i.now,
    event: i.event,
    pass: {
      id: found.pass.id,
      facts: {
        pass: found.pass,
        credential:
          'code' in req.input
            ? await credentialFacts(found.pass, i.originalCandidate, req.input.code)
            : {},
      },
    },
    approver: i.approver,
    profileAdmission: req.profileAdmission,
    // The release the answer was evaluated under still stands (the pre-commit read cannot hold it).
    ...originOpts(req, [
      ...(req.partyGrant && req.gateConds && req.partyApproval
        ? [
            ...(req.partyGuests?.(i.now) ?? []),
            condCheck(
              'lineage',
              ...req.gateConds,
              exists('admission_preselections', {
                id: req.partyApproval,
                pass_id: found.pass.id,
                scope_id: i.event?.id ?? null,
              }),
            ),
          ]
        : []),
      effectiveReleaseCheck(found.pass.id, found.liveCandidate?.templateSnapshot?.raw, i.specHold),
      // The zone that let the pass in is still live and still the session's (C6).
      ...(access
        ? [
            ...accessZoneChecks(access.chain, access.sessionId),
            accessInputPin(found.pass.id, found.pass.version),
          ]
        : []),
    ]),
    // Another pass's transfer can retire the presented credential after resolve (shared hash).
    credentialRefs: i.credentialRefs,
  });
}

/**
 * Each way a scan that did not get in closes, the first that applies: another scan admitted the
 * pass, the event is full, or a rule of its place failed (step 15's order). One ledger row per reason.
 */
export function heldWhy(
  admitted: ReturnType<typeof commitConditions>,
  capacity: ReturnType<typeof capacityOf>,
  occ: OccupancyCommit | null,
  capSource: 'gate' | 'entry',
): Omit<HeldVariant, 'variant'>[] {
  return heldReasons(admitted, capacity, occ?.holds ?? [], capSource);
}
