import { AppError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { attemptWithFacts } from './act-attempt-facts.ts';
import { type ActRequest, claimOf, rememberHistoryCapacities } from './act-claim.ts';
import { claimGrant, keysetOnGrant, sunSeenOnGrant } from './act-claim-grant.ts';
import {
  CommittedScanUnconfirmed,
  overrideEvidenceStmt,
  overrideFromResult,
  StaleScanAuthority,
} from './act-override.ts';
import { replayOutcome } from './act-replay.ts';
import type { SpecReads } from './act-spec-reads.ts';
import { type CredentialTombstoneSnapshot, credentialInputValid } from './credential-input.ts';
import type { ScanActor } from './guard.ts';
import { unknownOutcome } from './outcome.ts';
import { recoverScans } from './recover.ts';
import { collidingClaimCurrent } from './repo-act-claim-current.ts';
import { quarantineOnGrant, reopenOnGrant } from './repo-act-claim-reopen.ts';
import type { Candidate } from './repo-lookup.ts';
import { ObservedScanAmbiguity } from './repo-scan-effect.ts';
import {
  failScanStmt,
  pristineClaimFence,
  quarantineGateClaimStmt,
  releaseClaimStmt,
  type ScanRow,
} from './repo-scans.ts';
import { approverForRequest } from './repo-staff.ts';
import { planCandidateReads } from './resolve-candidates.ts';
import { verifyDoorRolling } from './rolling-door.ts';
import { afterReads } from './scan-capture.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import { pinStaffListFromResult } from './staff-pin.ts';

export const SCAN_IN_PROGRESS_MS = 15_000;

export const staleScanAuthority = () => new StaleScanAuthority();

/** Give a claim back unused: quarantine its gate and release the key. */
export async function releaseStaleClaim(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  scanId: string,
  claimAt: number,
  requestHash: string,
): Promise<void> {
  const original = pristineClaimFence(claimOf(ctx, actor, req, scanId, requestHash));
  await ctx.env.DB.batch([
    quarantineGateClaimStmt(ctx.env.DB, scanId, claimAt, original),
    releaseClaimStmt(ctx.env.DB, scanId, claimAt, original),
  ]);
}

/** The org's settings row is gone on the fast path: a fault. Free the claim just made, then refuse. */
export async function settingsMissing(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  requestHash: string,
  acquired: { id?: unknown; at?: unknown } | undefined,
): Promise<never> {
  ctx.log.error('scan.settings_missing', { orgId: actor.orgId, code: 'SCAN_SETTINGS_MISSING' });
  if (typeof acquired?.id === 'string' && typeof acquired.at === 'number')
    await releaseStaleClaim(ctx, actor, req, acquired.id, acquired.at, requestHash);
  throw staleScanAuthority();
}

export async function executeClaimedAction(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  scanId: string,
  claimAt: number,
  requestHash: string,
  credentials: CredentialTombstoneSnapshot,
  candidates: Candidate[] | null,
  undoWindow: number,
  overrideResult: D1Result | undefined,
  approverResult: D1Result | undefined,
  /** The preflight the claim batch read speculatively; null on a reopen. */
  spec: SpecReads | null = null,
  live?: 'verified' | 'stale',
): Promise<ScanEvaluation> {
  let failureCommitted = false;
  try {
    const capturedOverride = req.overrideOf ? await overrideFromResult(ctx, overrideResult) : null;
    return await attemptWithFacts(
      ctx,
      actor,
      req,
      scanId,
      claimAt,
      requestHash,
      credentials,
      candidates,
      undoWindow,
      capturedOverride,
      pinStaffListFromResult(approverResult),
      () => {
        failureCommitted = true;
      },
      spec,
      live,
    );
  } catch (cause) {
    const error = cause;
    if (failureCommitted) {
      if (error instanceof ObservedScanAmbiguity) throw staleScanAuthority();
      throw error;
    }
    if (error instanceof StaleScanAuthority) {
      await releaseStaleClaim(ctx, actor, req, scanId, claimAt, requestHash);
    } else if (!(error instanceof CommittedScanUnconfirmed)) {
      const observedAmbiguous = error instanceof ObservedScanAmbiguity;
      await failScanStmt(ctx.env.DB, scanId, { at: claimAt, observedAmbiguous }).run();
      if (observedAmbiguous) throw staleScanAuthority();
    }
    throw error;
  }
}

/** The same key came again. */
export async function replayOrReopenClaim(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  hash: string,
  credentials: CredentialTombstoneSnapshot,
  undoWindow: number,
  snapshot: { row: ScanRow | null; credentialsClear: boolean },
  allowReopen = true,
): Promise<ScanEvaluation> {
  if (!credentialInputValid(req.input, credentials)) return unknownOutcome(credentials);
  const row = snapshot.row;
  if (!snapshot.credentialsClear) return unknownOutcome(credentials);
  if (!row) return unknownOutcome(credentials);
  const now = ctx.clock.now();
  const mismatch = row.requestHash !== hash;
  const inProgress =
    row.reason !== 'stale' && row.state === 'pending' && now - row.at < SCAN_IN_PROGRESS_MS;
  if (mismatch || inProgress) {
    if (allowReopen) {
      if (
        !(await collidingClaimCurrent(
          ctx,
          actor,
          credentials.credentialTombstoneRefs,
          row,
          req.idempotencyKey,
        ))
      )
        return unknownOutcome(credentials);
    }
    if (mismatch)
      throw new ValidationError(
        'That key was used for a different scan.',
        [],
        'IDEMPOTENCY_KEY_REUSED',
      );
    throw new AppError('SCAN_IN_PROGRESS', 409, 'This scan is still being recorded. Try again.', {
      headers: { 'retry-after': '1' },
    });
  }
  if (row.reason === 'stale' || (row.state === 'failed' && row.reason !== null))
    return unknownOutcome(credentials);
  if (row.state === 'done') return replayOutcome(ctx, actor, req, row, credentials);
  if (!allowReopen) return unknownOutcome(credentials);
  if (row.state === 'failed' || row.state === 'pending') {
    const claimBase = claimOf(ctx, actor, req, row.id, hash);
    const plan = await planCandidateReads(
      ctx,
      actor,
      req.input,
      credentials,
      () => ({ sql: '1', params: [] }),
      true,
    );
    const claim = {
      ...claimBase,
      now: plan.now,
      ...(actor.tag?.sun ? { sun: actor.tag.sun } : {}),
    };
    const claimAt = Math.max(row.at + 1, plan.now);
    if (!Number.isSafeInteger(claimAt)) throw staleScanAuthority();
    const overrideQuery = overrideEvidenceStmt(ctx, actor, req);
    // One grant: the actor is who the guard saw, and only a pristine generation reopens.
    const g = claimGrant(ctx, actor, claim);
    const reopened = reopenOnGrant(g, claim, row.at, claimAt, row.state);
    sunSeenOnGrant(g, claim);
    if (row.state === 'failed') quarantineOnGrant(g, claim, row.at);
    keysetOnGrant(g, ctx.env.DB, credentials.credentialKeysetCommitment);
    const done = await g.commitWith(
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
                actor.mode,
                actor.settings.approvals === 'desk',
              ),
            ]
          : []),
      ]),
    );
    const results = done.after;
    const reopenedAt = (done.writes[g.indexOf(reopened)]?.results?.[0] as { at?: unknown })?.at;
    if (reopenedAt !== claimAt) {
      // The grant held, so the actor is authorized: a pending generation with effects is recovered.
      if (row.state === 'pending') await recoverScans(ctx, [row]);
      return unknownOutcome(credentials);
    }
    const found = plan.finish(results.slice(0, plan.stmts.length));
    // The reread is a door read like the first: a LiveCode is verified again, never carried over.
    const door = plan.rolling
      ? await verifyDoorRolling(ctx, actor, plan.rolling, results, found)
      : { candidates: found, live: undefined };
    const reread = door.candidates;
    if (plan.capacityStmt) rememberHistoryCapacities(reread, results[plan.stmts.length]);
    const overrideIndex = plan.stmts.length + (plan.capacityStmt ? 1 : 0);
    return executeClaimedAction(
      ctx,
      actor,
      req,
      row.id,
      claimAt,
      hash,
      credentials,
      reread,
      undoWindow,
      overrideQuery ? results[overrideIndex] : undefined,
      req.approval ? results[overrideIndex + (overrideQuery ? 1 : 0)] : undefined,
      null,
      door.live,
    );
  }
  return unknownOutcome(credentials);
}
