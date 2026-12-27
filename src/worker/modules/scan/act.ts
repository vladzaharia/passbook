import { seedEntitlements } from '../../platform/entitlements.ts';
import { AppError, ValidationError } from '../../platform/errors.ts';
import { entitlementRowsStmt } from '../../platform/repo-entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { decodePlatformSettings } from '../settings/service.ts';
import {
  type ActRequest,
  type ActRequestInput,
  claimOf,
  rememberHistoryCapacities,
  requestHashOf,
} from './act-claim.ts';
import {
  claimGrant,
  claimOnGrant,
  keysetOnGrant,
  sunSeenOnGrant,
  tagSeenOnGrant,
} from './act-claim-grant.ts';
import {
  executeClaimedAction,
  releaseStaleClaim,
  replayOrReopenClaim,
  settingsMissing,
  staleScanAuthority,
} from './act-claim-lifecycle.ts';
import { settleActFailure } from './act-failure.ts';
import { FastClaimDenied, GRANT_DENIED } from './act-fast-denial.ts';
import { readInitial } from './act-initial-reads.ts';
import { boundOrigin, readOrigin } from './act-origin.ts';
import { overrideEvidenceStmt } from './act-override.ts';
import { planSpecReads } from './act-spec-reads.ts';
import { staleActorRefusal } from './act-stale-refusal.ts';
import { recordTagStop } from './act-tag-stop.ts';
import { narrowForCandidates } from './admits.ts';
import {
  type CredentialTombstoneSnapshot,
  captureCredentialTombstoneSnapshot,
  credentialInputValid,
  credentialTombstoneRefsForInput,
} from './credential-input.ts';
import type { ScanActor } from './guard.ts';
import { refuseKeyApproval } from './guard-api-key.ts';
import { missCounterRead, refuseOverCap } from './misses.ts';
import { unknownOutcome } from './outcome.ts';
import { authorizeProfileAdmission } from './profile-admission.ts';
import { replayScanByKeyStmt, replayScanFromResult } from './repo-act-authority.ts';
import { planClaimSettings } from './repo-claim-settings.ts';
import { approverForRequest } from './repo-staff.ts';
import { findCandidates, planCandidateReads } from './resolve-candidates.ts';
import { verifyDoorRolling } from './rolling-door.ts';
import { readRollingQuad, spendRollingQuad } from './rolling-quad-verify.ts';
import { afterReads, capturingContext } from './scan-capture.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import type { TagAct } from './tag-scan.ts';

/**
 * `POST /actions` (SA 8.4): claim the key, evaluate, decide, gate, finalize, answer. A tag read brings
 * its reads to the first batch and acts on the pass they choose (design §4.3).
 */
export async function act(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ActRequestInput,
  tag?: TagAct,
): Promise<ScanEvaluation> {
  try {
    return await actOnce(ctx, actor, request, tag, null);
  } catch (error) {
    if (!(error instanceof FastClaimDenied)) throw error;
    return await actOnce(ctx, actor, request, tag, error.refusal);
  }
}

async function actOnce(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ActRequestInput,
  tag: TagAct | undefined,
  /** Null: try the fast path. A refusal: the fast path's grant raised it, so read first. */
  denied: AppError | null,
): Promise<ScanEvaluation> {
  ctx = capturingContext(ctx);
  refuseKeyApproval(actor, request);
  if (request.approval && !request.approval.staffId && actor.settings.staffSignIn)
    throw new ValidationError('Choose the manager.', [], 'PIN_MANAGER_REQUIRED');
  // `alone` is the signed-in requester's own approval: naming anyone else checks no one's PIN.
  if (
    request.approval?.alone &&
    request.approval.staffId !== undefined &&
    request.approval.staffId !== (actor.staff?.id ?? null)
  )
    throw new ValidationError(
      'Approve your own request with your own staff id.',
      [],
      'PIN_ALONE_NOT_SELF',
    );
  let credentials: CredentialTombstoneSnapshot | null = null;
  // Once the read or the claim grant held, a later refusal is a real race, not a stale guard cache.
  let held = false;
  try {
    const [hash, derived, originRow] = await Promise.all([
      requestHashOf(request, tag?.ref),
      credentialTombstoneRefsForInput(ctx, actor.orgId, actor.mode, request.input, true, 'defer'),
      readOrigin(ctx, actor, request),
    ]);
    const identified = boundOrigin(ctx, actor, request, originRow);
    const captured = captureCredentialTombstoneSnapshot(derived);
    credentials = captured;
    // A device with no role or an invalid scope accepts nothing; the rest of the actor is read now.
    if (actor.role === null || actor.invalidScannerScope) throw staleScanAuthority();
    // The door fast path (no tag, one event) skips the first batch: the claim's grant is the same
    // authority check, and settings, entitlements, the replay and the tombstone clear ride its reads.
    const direct = 'tag' in request.input ? null : request.input;
    const fast = denied === null && direct !== null && !actor.events && !request.continuation;
    let initial: D1Result[] = [];
    let req: ActRequest;
    // The actor as the guard saw it: a tag refusal is recorded without the tag the read chose.
    const unchosen = actor;
    let undoWindow = 0;
    if (fast) req = { ...request, input: direct, identified };
    else {
      initial = await readInitial(ctx, actor, request, captured, tag);
      const settings = initial[1];
      if (!settings || (initial[2]?.results?.[0] as { authorized?: unknown })?.authorized !== 1) {
        // After a refused grant the change landed between the guard and now: it is that refusal.
        if (denied) {
          const moved = await staleActorRefusal(ctx, actor, false);
          if (moved) throw moved;
        }
        throw staleScanAuthority();
      }
      held = true;
      undoWindow = decodePlatformSettings(settings)['scan.undoWindowMinutes'];
      seedEntitlements(
        ctx,
        actor.orgId,
        (initial[4]?.results ?? []) as { key: string; value: string }[],
      );
      if ('tag' in request.input) {
        if (!tag) throw staleScanAuthority();
        // A finished scan replays with its stored pass (none for a refused tag), whatever the tag reads
        // now. A claim that did not finish is retried on the pass the tag chooses now.
        const replayed = replayScanFromResult(initial[0]);
        const chosen =
          replayed?.state === 'done'
            ? { actor, input: { passId: replayed.passId ?? '', method: 'nfc' as const } }
            : await tag.choose(initial.slice(5));
        if (!('input' in chosen))
          return replayed
            ? unknownOutcome(captured)
            : await recordTagStop(ctx, actor, request, hash, captured, chosen);
        actor = chosen.actor;
        req = { ...request, input: chosen.input, identified };
      } else req = { ...request, input: request.input, identified };
    }
    actor = { ...actor, credentialKeysetCommitment: captured.credentialKeysetCommitment };
    if (!credentialInputValid(req.input, captured)) return unknownOutcome(captured);
    // A mixed scope claims, replays and admits under the one entry that admits the pass.
    if (actor.events) {
      const found = await findCandidates(ctx, actor, req.input, captured);
      actor = narrowForCandidates(actor, found, ctx.clock.now());
    }
    const previous = fast ? null : replayScanFromResult(initial[0]);
    if (previous)
      return await replayOrReopenClaim(ctx, actor, req, hash, captured, undoWindow, {
        row: previous,
        credentialsClear: !!initial[3]?.results?.length,
      });
    if (req.continuation) await authorizeProfileAdmission(ctx, actor, req);
    const scanId = ctx.ids.ordered();
    const claimBase = claimOf(ctx, actor, req, scanId, hash);
    const plan = await planCandidateReads(
      ctx,
      actor,
      req.input,
      captured,
      () => ({ sql: '1', params: [] }),
      true,
    );
    // The plan drops it once the org's typed quad cap is seen closed; the batch layout is fixed before that.
    const quadPlanned = !!plan.rollingQuad;
    const claim = {
      ...claimBase,
      now: plan.now,
      ...(actor.tag?.sun ? { sun: actor.tag.sun } : {}),
    };
    const overrideQuery = overrideEvidenceStmt(ctx, actor, req);
    const g = claimGrant(ctx, actor, claim, plan.matchInput, req.profileAdmission);
    // A fast claim, on a credential of its own, reads the preflight of the pass it names in the same trip.
    const spec =
      fast && plan.matchInput && !req.overrideOf && !req.approval && !actor.tag
        ? planSpecReads(ctx, actor, plan.matchInput, plan.now)
        : null;
    const settingsRead = planClaimSettings(ctx, actor.orgId);
    const claimed = claimOnGrant(g, claim);
    tagSeenOnGrant(g, claim);
    sunSeenOnGrant(g, claim);
    keysetOnGrant(g, ctx.env.DB, captured.credentialKeysetCommitment);
    // One round trip: the grant claims the key, and the reads that follow see that claim.
    const tagId = actor.tag?.sun ? actor.tag.tagId : null;
    let done: Awaited<ReturnType<typeof g.commitWith>>;
    try {
      done = await g.commitWith(
        afterReads([
          ...plan.stmts,
          ...(plan.capacityStmt ? [plan.capacityStmt] : []),
          ...(overrideQuery ? [overrideQuery] : []),
          ...(req.approval
            ? [
                approverForRequest(
                  ctx.env.DB,
                  actor.orgId,
                  req.approval,
                  actor.settings.approvals === 'desk',
                ),
              ]
            : []),
          replayScanByKeyStmt(ctx.env.DB, actor.actorKey, req.idempotencyKey),
          ...(fast ? [settingsRead.stmt, entitlementRowsStmt(ctx.env.DB, actor.orgId)] : []),
          ...(spec?.stmts ?? []),
          ...(quadPlanned ? [missCounterRead(ctx.env.DB, actor, plan.now)] : []),
        ]),
      );
    } catch (error) {
      // The grant is the fast path's authority check. Its refusal takes the path that reads first, so a
      // replay, a stale actor and a lost credential are told apart as they always were.
      if (fast && error instanceof AppError && GRANT_DENIED.has(error.code))
        throw new FastClaimDenied(error);
      // A read used in between: recorded against the tag, like a sequential replay, without using anything up.
      if (tagId && error instanceof AppError && error.code === 'TAG_SUN_REPLAY') {
        ctx.log.info('scan.tag_refused', { orgId: actor.orgId, code: 'TAG_SUN_REPLAY' });
        return await recordTagStop(ctx, unchosen, request, hash, captured, {
          reason: 'tag_invalid',
          tagId,
          miss: false,
        });
      }
      throw error;
    }
    held = true;
    const results = done.after;
    const acquired = (done.writes[g.indexOf(claimed)]?.results ?? [])[0] as
      | { id?: unknown; at?: unknown }
      | undefined;
    const found = plan.finish(results.slice(0, plan.stmts.length));
    // A typed QuadCode is read only below the actor's miss cap; its step is spent once the claim is held.
    const capRow = quadPlanned ? results[results.length - 1]?.results?.[0] : undefined;
    const quadResults = quadPlanned ? results.slice(0, -1) : results;
    let capped: AppError | null = null;
    if (quadPlanned) {
      try {
        refuseOverCap(capRow, plan.now);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        capped = error;
      }
    }
    const quad =
      found && plan.rollingQuad && !capped
        ? await readRollingQuad(ctx, actor, plan.rollingQuad, quadResults)
        : null;
    const door = plan.rolling
      ? await verifyDoorRolling(ctx, actor, plan.rolling, results, found)
      : {
          candidates: found && quad ? [...found, ...quad.candidates] : found,
          live: undefined,
        };
    let { candidates } = door;
    if (plan.capacityStmt) rememberHistoryCapacities(candidates, results[plan.stmts.length]);
    const overrideIndex = plan.stmts.length + (plan.capacityStmt ? 1 : 0);
    const collisionIndex = overrideIndex + (overrideQuery ? 1 : 0) + (req.approval ? 1 : 0);
    if (fast) {
      const settings = results[collisionIndex + 1];
      if (!settings) return await settingsMissing(ctx, actor, req, hash, acquired);
      undoWindow = decodePlatformSettings(settingsRead.take(settings))['scan.undoWindowMinutes'];
      seedEntitlements(
        ctx,
        actor.orgId,
        (results[collisionIndex + 2]?.results ?? []) as { key: string; value: string }[],
      );
    }
    spec?.load(quadResults.slice(collisionIndex + 3));
    if (capped) {
      if (acquired)
        await releaseStaleClaim(
          ctx,
          actor,
          req,
          acquired.id as string,
          acquired.at as number,
          hash,
        );
      throw capped;
    }
    if (!acquired) {
      return await replayOrReopenClaim(ctx, actor, req, hash, captured, undoWindow, {
        row: replayScanFromResult(results[collisionIndex]),
        // The candidate plan's own tombstone clear answers it; the keyset placeholder precedes it.
        credentialsClear: !!results[plan.clearIndex]?.results?.length,
      });
    }
    if (
      typeof acquired.id !== 'string' ||
      typeof acquired.at !== 'number' ||
      !Number.isSafeInteger(acquired.at)
    )
      throw staleScanAuthority();
    if (quad?.spend && !(await spendRollingQuad(ctx, actor, quad.spend)) && candidates)
      candidates = candidates.filter((c) => c.matchedBy !== 'quad');
    return await executeClaimedAction(
      ctx,
      actor,
      req,
      acquired.id,
      acquired.at,
      hash,
      captured,
      candidates,
      undoWindow,
      overrideQuery ? results[overrideIndex] : undefined,
      req.approval ? results[overrideIndex + (overrideQuery ? 1 : 0)] : undefined,
      spec,
      door.live,
    );
  } catch (error) {
    if (error instanceof FastClaimDenied) throw error;
    return await settleActFailure(ctx, actor, error, credentials, held);
  }
}
