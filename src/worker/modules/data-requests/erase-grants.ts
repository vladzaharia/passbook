import { type Grant, jobGrant } from '../../platform/authority.ts';
import { lt } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { PreparedReceipt } from '../retention/receipt-service.ts';
import type { ErasePhase } from './repo-erase.ts';

const CODES = { lineage: 'DATA_REQUEST_STALE', stale: 'DATA_REQUEST_STALE' } as const;

/** The erase job's grant: held in the request's org, limited to the request and its pass snapshot. */
function eraseGrant(ctx: ServiceContext, orgId: string, requestId: string, step: string): Grant {
  return jobGrant(ctx, {
    job: 'data-request-erase',
    purpose: `org.job.data_request.${step}`,
    orgId,
    target: requestId,
    codes: CODES,
    tables: ['data_requests', 'data_request_passes'],
  });
}

const audit = (
  g: Grant,
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  action: string,
  detail: Record<string, unknown>,
) =>
  grantedAudit(g, ctx, {
    orgId,
    actorType: 'system',
    actorId: null,
    action: `data_request.${action}`,
    targetType: 'data_request',
    targetId: requestId,
    detail,
  });

/**
 * Moves one snapshot row to the next phase; a row another run already moved stays as it is. Returns false
 * when the running total moved under this run, so the caller reads it again.
 */
export async function markPass(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  ref: string,
  from: ErasePhase,
  to: ErasePhase,
  extra: {
    purgedAt?: number;
    counts?: { from: string | null; to: string };
    /** The files the delete will remove, kept so a rerun finds them if the rows go first. */
    keys?: string | null;
  } = {},
): Promise<boolean> {
  const g = eraseGrant(ctx, orgId, requestId, 'mark');
  g.joined('data_request_passes', {
    where: { request_id: requestId, pass_ref: ref, phase: from },
    set: {
      phase: to,
      ...(extra.purgedAt === undefined ? {} : { purged_at: extra.purgedAt }),
      ...(extra.keys === undefined ? {} : { staged_keys: extra.keys }),
    },
  });
  // The running total moves only if nobody else changed it; a lost race undercounts files, never passes.
  if (extra.counts)
    g.update('data_requests', {
      set: { erased_counts: extra.counts.to },
      where: { id: requestId, erased_counts: extra.counts.from },
    });
  const results = await g.commit();
  return !extra.counts || (results[1]?.meta.changes ?? 0) === 1;
}

/** A pass that is no longer the listed person's: left alone and out of the receipt. */
export async function releasePass(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  ref: string,
  from: ErasePhase,
): Promise<void> {
  const g = eraseGrant(ctx, orgId, requestId, 'release');
  g.joined('data_request_passes', {
    where: { request_id: requestId, pass_ref: ref, phase: from },
    set: { released_at: ctx.clock.now() },
  });
  await g.commit();
}

const LEASE_MS = 10 * 60_000;

/** One run at a time: the lease this run holds (its expiry), or null when another run has it. */
export async function claimLease(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
): Promise<number | null> {
  const now = ctx.clock.now();
  const g = eraseGrant(ctx, orgId, requestId, 'lease');
  const set = { erase_lease_until: now + LEASE_MS, erase_last_at: now };
  g.update('data_requests', { set, where: { id: requestId, erase_lease_until: null } });
  g.update('data_requests', { set, where: { id: requestId, erase_lease_until: lt(now) } });
  const results = await g.commit();
  return results.some((r) => (r?.meta.changes ?? 0) === 1) ? set.erase_lease_until : null;
}

/** Clears this run's own lease only: one that expired and was claimed again belongs to the newer run. */
export async function releaseLease(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  lease: number,
): Promise<void> {
  const g = eraseGrant(ctx, orgId, requestId, 'lease');
  g.update('data_requests', {
    set: { erase_lease_until: null },
    where: { id: requestId, erase_lease_until: lease },
  });
  await g.commit();
}

/** Marks the provider wait once; true the first time. */
export async function markProvidersSlow(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
): Promise<boolean> {
  const g = eraseGrant(ctx, orgId, requestId, 'slow');
  g.update('data_requests', {
    set: { providers_slow_since: ctx.clock.now() },
    where: { id: requestId, providers_slow_since: null },
  });
  const [result] = await g.commit();
  return (result?.meta.changes ?? 0) === 1;
}

/** A held pass defers the request; the passes not under the hold went through. */
export async function holdRequest(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  detail: Record<string, unknown>,
): Promise<boolean> {
  const g = eraseGrant(ctx, orgId, requestId, 'hold');
  g.update('data_requests', {
    set: { state: 'on_hold' },
    inc: ['row_version'],
    where: { id: requestId, state: 'erasing' },
  });
  audit(g, ctx, orgId, requestId, 'hold', detail);
  const [result] = await g.commit();
  return (result?.meta.changes ?? 0) === 1;
}

export async function resumeRequest(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
): Promise<boolean> {
  const g = eraseGrant(ctx, orgId, requestId, 'resume');
  g.update('data_requests', {
    set: { state: 'erasing' },
    inc: ['row_version'],
    where: { id: requestId, state: 'on_hold' },
  });
  audit(g, ctx, orgId, requestId, 'resume', {});
  const [result] = await g.commit();
  return (result?.meta.changes ?? 0) === 1;
}

/** The request moves to its next phase; `counts` replaces the running total in the same batch. */
export async function enterPhase(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  from: 'passes' | 'scrub',
  to: 'scrub' | 'receipt',
  counts?: string,
): Promise<void> {
  const g = eraseGrant(ctx, orgId, requestId, 'phase');
  g.update('data_requests', {
    set: { phase: to, ...(counts === undefined ? {} : { erased_counts: counts }) },
    where: { id: requestId, state: 'erasing', phase: from },
  });
  await g.commit();
}

/**
 * `erasing` to `done` in one batch with the receipt: the receipt row runs first and the flip only follows it,
 * so a request is never done without its receipt, nor receipted twice. The email and note go with the close.
 */
export async function finishRequest(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  receipt: PreparedReceipt['stmt'],
  counts: string,
  detail: Record<string, unknown>,
): Promise<boolean> {
  const g = eraseGrant(ctx, orgId, requestId, 'done');
  g.update('data_requests', {
    set: {
      state: 'done',
      closed_at: ctx.clock.now(),
      closed_by: 'system',
      contact_email: null,
      note: null,
      erased_counts: counts,
    },
    inc: ['row_version'],
    where: { id: requestId, state: 'erasing', phase: 'receipt' },
    require: 'one',
  });
  audit(g, ctx, orgId, requestId, 'done', detail);
  const [result] = await g.commitAfter(receipt);
  return (result?.meta.changes ?? 0) === 1;
}
