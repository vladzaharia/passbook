import type { ScanOutcome, ScanReason } from '../../../shared/contracts/scan.ts';
import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import { notExists } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { planReceiptOffer } from '../people/first-use.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import { scanAccessOf, waiveOf } from './access.ts';
import { commitConditions, lostReason } from './act-check-in-facts.ts';
import { checkInFinalizer, planCheckInDisplay } from './act-check-in-finalize.ts';
import { capacityOf, heldWhy, openCheckInGrant } from './act-check-in-grant.ts';
import {
  eventPlaceInputs,
  occupancyAfter,
  occupancyReads,
  planOccupancyCommit,
} from './act-check-in-occupancy.ts';
import { finishCheckInResult } from './act-check-in-result.ts';
import { addCheckInStatements } from './act-check-in-statements.ts';
import { checkInVariants, signVariants } from './act-check-in-variants.ts';
import type { ActRequest } from './act-claim.ts';
import { heldOutcome } from './act-held.ts';
import type { HeldHolder } from './act-held-holder.ts';
import { originOnWin } from './act-origin.ts';
import { StaleScanAuthority } from './act-override.ts';
import type { ActionHistoryPreflight } from './act-preflight.ts';
import { deferTermStart } from './act-term-stamp.ts';
import type { ScanActor } from './actor.ts';
import { planCommitCounts } from './counts.ts';
import type { LedgerFacts } from './ledger.ts';
import type { PreparedPhotoGrant } from './member-photo.ts';
import { viaName } from './occupancy/admission.ts';
import { planOptionalOffer } from './profile-optional-view.ts';
import { ACCESS_GATE, accessCountStmt } from './repo-access.ts';
import type * as gates from './repo-gates.ts';
import type { Candidate } from './repo-lookup.ts';
import { doneOkPredicate, type SpecHold } from './repo-scan-checks.ts';
import type { Found } from './resolve.ts';
import { afterReads } from './scan-capture.ts';
import type { StopAuthority } from './scan-stop-authority.ts';
import type { ScanApprover } from './scan-write-grant.ts';
import { overrideOpen } from './scan-write-statements.ts';
import type { PinReservation } from './staff-pin.ts';

interface CheckInSuccessInput {
  ctx: ServiceContext;
  actor: ScanActor;
  found: Found;
  req: ActRequest;
  history: ActionHistoryPreflight | null;
  photo: PreparedPhotoGrant | null;
  reservation: PinReservation | null;
  action: ResolvedScanAction;
  undoWindow: number;
  gate: gates.GateKey;
  claim: gates.GateClaim;
  presencePlan: Found['admission'];
  stopAuthority: StopAuthority;
  originalCandidate: Candidate | null;
  facts: Omit<LedgerFacts, 'outcome' | 'reason'>;
  specHold: SpecHold | undefined;
  approver: ScanApprover | null;
  onFailureCommitted(): void;
}

/**
 * Commit the preflighted gate effect in one grant batch. A scan that loses the gate (or finds the
 * event full) in the meantime commits a truthful heads-up in the same trip, so ten racing scanners
 * give one `ok` and nine `already_done`, and nothing is half written.
 */
export async function commitCheckInSuccess(input: CheckInSuccessInput): Promise<ScanOutcome> {
  const { ctx, actor, found, req, history, photo, reservation, action } = input;
  const { undoWindow, gate, claim, presencePlan, stopAuthority, originalCandidate } = input;
  const { facts, approver, specHold, onFailureCommitted } = input;
  const { scanId, claimAt, effect } = claim;
  const { actor: authorityActor, approvedBy, event } = claim.authority;
  const now = ctx.clock.now();
  const access = found.access && gate.actionId === ACCESS_GATE ? found.access : null;
  const overrideOf = req.overrideOf ?? null;
  const occupancy = found.occupancy ?? null;
  const eventIn = eventPlaceInputs(
    occupancy,
    gate.passId,
    presencePlan,
    effect.presenceBefore,
    action,
    now,
  );
  const occ = occupancy
    ? planOccupancyCommit(occupancy, {
        passId: found.pass.id,
        scanId,
        now: claim.now,
        access,
        override: claim.authority.override?.reason ?? null,
        open: [...(overrideOf ? [overrideOpen(overrideOf)] : []), ...(req.gateConds ?? [])],
        // A re-entry event keeps the admission's single or daily limit as a condition of the entry.
        ...eventIn,
        // A first exit inserts its gate (insert or nothing): no other gate row may appear first.
        gateAsRead: effect.gateBefore
          ? null
          : notExists('scan_gates', {
              pass_id: gate.passId,
              action_id: gate.actionId,
              scope: gate.scope,
            }),
      })
    : null;
  if (occupancy && !occ) throw new StaleScanAuthority();
  const variant = checkInVariants({
    ctx,
    actor,
    found,
    action,
    facts,
    gate,
    claim,
    stopAuthority,
    presenceScope: occupancy?.place ?? presencePlan?.scope ?? null,
    accessGate: !!access,
  });
  const lost = lostReason(claim.gate);
  const capacity = capacityOf(claim);
  // The admission or override that let this scan in, repeated in the gate write (another door wins).
  // At an event place the builder holds in and out; only a limit's own conditions repeat here.
  const base = commitConditions(
    gate.passId,
    occupancy ? (eventIn.limit?.length ? presencePlan : undefined) : presencePlan,
    effect.presenceBefore,
    overrideOf,
  );
  const admitted: typeof base = eventIn.limit?.length
    ? { ...base, reason: 'already_done', source: 'entry' }
    : base;
  // Each way a scan that did not get in closes, the first that applies: another scan admitted the
  // pass, the event is full, or a rule of its place failed (step 15's order). One ledger row per reason.
  const why = heldWhy(admitted, capacity, occ, event?.hardLimit ? 'entry' : 'gate');
  const { ok, lostVariant, held } = await signVariants(variant, lost, why);

  const finalized = checkInFinalizer({
    scanId,
    claimAt,
    found,
    action,
    overrideOf,
    approvedBy,
    helpRequestId: approver?.redeem?.requestId ?? null,
    approvedFor: approver?.approvedFor ?? null,
    eventId: event?.id ?? null,
    access,
    presenceScope: occupancy?.place ?? presencePlan?.scope,
  });
  const displayPlan = await planCheckInDisplay(ctx, actor, found, {
    history,
    retention: ok.retention,
    final: finalized('ok', null),
    access,
    now,
  });
  const g = await openCheckInGrant(ctx, authorityActor, {
    now,
    event: event ?? null,
    found,
    req,
    approver,
    specHold,
    access,
    originalCandidate,
    credentialRefs: claim.credentialTombstoneRefs,
  });
  const statements = addCheckInStatements(g, {
    gate,
    claim,
    at: now,
    presencePlan,
    overrideOf,
    capacity,
    admitted,
    lost,
    finalized,
    gateConds: req.gateConds,
    onWin: originOnWin(req),
    afterWin: req.afterWin,
    occupancy: occ,
    access: access
      ? {
          templateId: found.pass.templateId,
          gapMs: access.gapMs,
          waitMs: access.waitMs,
          limit: access.limit,
          waiveWait: waiveOf(claim.authority.override?.reason).wait,
          waiveLimit: waiveOf(claim.authority.override?.reason).limit,
        }
      : null,
    variants: { ok, held, lost: lostVariant },
  });
  if (!statements) throw new StaleScanAuthority();
  const { finalOk, finalVisit, holder, presenceHolder } = statements;
  // The verified PIN's attempt comes back with the scan, in the same commit.
  if (reservation) g.include(...reservation.refundParts());
  // One transaction: the grant, then the reads that must see its writes.
  const counts = planCommitCounts(ctx, actor, req.dayStart);
  const finishAt = ctx.clock.now();
  const done = doneOkPredicate(scanId);
  const bound = displayPlan.bind(finishAt, done);
  const places = occ ? occupancyReads(actor.orgId, found.pass.mode, occ) : null;
  const offer =
    found.liveCandidate?.profileFirstUse && occupancy?.direction !== 'out'
      ? planReceiptOffer(ctx, actor, req, found.pass.id, scanId, now)
      : null;
  const optional =
    found.liveCandidate?.profileFirstUse && occupancy?.direction !== 'out'
      ? planOptionalOffer(ctx, actor, req, scanId, now)
      : null;
  const offers = [...(offer ? [offer.read] : []), ...(optional ? [optional.read] : [])];
  const committed = await g.commitWith([
    ...afterReads([
      ...counts.stmts,
      ...bound.stmts,
      ...(access ? [accessCountStmt(ctx.env.DB, found.pass.id)] : []),
    ]),
    ...(places?.reads ?? []),
    ...offers,
  ]);
  reservation?.markRefunded();
  const results = committed.writes;
  const at = (s: Parameters<typeof g.indexOf>[0]) => results[g.indexOf(s)] as D1Result;
  const rows = (s: Parameters<typeof g.indexOf>[0]) => (at(s).results ?? []).length;
  const startedVisit = !!finalVisit && rows(finalVisit) > 0;
  const wonIt = startedVisit || rows(finalOk) > 0;
  const closed = statements.held.find((h) => rows(h.statement) > 0);
  const admitLost = !!closed?.admit;
  if (!wonIt) onFailureCommitted();
  const read = await counts.read(committed.after);
  const rest = committed.after.slice(counts.stmts.length, committed.after.length - offers.length);
  const place =
    occ && places
      ? occupancyAfter(
          occ,
          rest.slice(bound.stmts.length + (access ? 1 : 0)),
          places.loss,
          wonIt,
          viaName(actor.scanner?.name, actor.staff?.name),
        )
      : null;
  const reason: ScanReason = closed?.reason ?? place?.lost ?? lost;
  if (!wonIt) {
    const holderOf = (s: unknown) => at(s as never).results?.[0] as HeldHolder | undefined;
    // Another scan admitted the pass first: name it, and offer no override (as a fresh read would).
    const heldAnswer = heldOutcome({
      ctx,
      actor,
      found,
      action,
      scanId,
      reason,
      holder: (admitLost && presenceHolder && holderOf(presenceHolder)) || holderOf(holder),
      read,
      display: null,
      now: finishAt,
      ...(closed ? { source: closed.source } : {}),
      ...(place?.hard || (reason === 'capacity_full' && event?.hardLimit)
        ? { hardLimit: true }
        : {}),
    });
    const answer = {
      ...heldAnswer,
      ...(closed?.outcome === 'refused' ? { kind: 'refused' as const, overridable: false } : {}),
      ...(place ? { occupancy: place.view } : {}),
    };
    return admitLost ? { ...answer, overridable: false, refusalOverridable: false } : answer;
  }
  const outcome = finishCheckInResult({
    ctx,
    actor,
    authorityActor,
    found,
    action,
    scanId,
    now,
    undoWindow,
    read,
    display: {
      finalize: (r) => bound.finalize(r),
      results: rest.slice(0, bound.stmts.length),
    },
    photo,
    hasPresence: !!presencePlan,
    occupancy: place?.view ?? null,
    access: access
      ? scanAccessOf(access.decision, {
          visits: {
            used: Number(
              (rest[bound.stmts.length]?.results?.[0] as { count?: number })?.count ?? 0,
            ),
            limit: access.limit,
          },
          visit: startedVisit,
        })
      : null,
  });
  if (
    found.liveCandidate?.profileFirstUse &&
    occupancy?.direction !== 'out' &&
    profileEnabledForScanner(ctx, 'delivery', actor)
  )
    ctx.waitUntil(
      ctx.env.JOBS.send({ kind: 'profile.first_use', orgId: actor.orgId, passId: found.pass.id }),
    );
  deferTermStart({
    ctx,
    actor,
    found,
    req,
    action,
    claim,
    originalCandidate,
    specHold,
    approver: approver && { ...approver, sole: undefined, redeem: undefined },
  });
  if (!offers.length || outcome.checkIn?.direction === 'out') return outcome;
  const offerResults = committed.after.slice(-offers.length);
  return {
    ...outcome,
    ...(offer?.offered(offerResults[0]) ? { receiptOffer: true as const } : {}),
    ...(optional?.offered(offerResults.at(-1)) ? { optionalView: true as const } : {}),
  };
}
