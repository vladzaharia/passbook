import type { Mode } from '../../../shared/contracts/common.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { type Check, exactlyOne } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { gte, lt } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { creatorLost } from './repo-tag-creator.ts';
import { type JobRow, jobExpiresAt, jobRow, lapsedState, liveJobOf } from './repo-tag-jobs.ts';

export const JOB_TABLES = ['nfc_tag_jobs'] as const;
export const JOB_CODES = { lineage: 'TAG_JOB_REVOKED', stale: 'TAG_JOB_ENDED' } as const;

export type JobPurpose = `org_mode.nfc.tag.${
  | 'job_create'
  | 'job_cancel'
  | 'job_take_over'
  | 'job_settle'
  | 'job_shown'
  | 'job_device_cancel'}`;

/** A Console or API grant over the job table, under the creator-side authority. */
export function tenantJobGrant(
  ctx: ServiceContext,
  purpose: JobPurpose,
  a: TenantPassWrite,
  checks: Check[] = [],
): Grant {
  return grant(ctx, {
    purpose,
    principal: tenantPrincipal(a),
    checks: [...capabilityChecks(a), ...checks],
    codes: JOB_CODES,
    tables: [...JOB_TABLES],
  });
}

export interface NewJob {
  id: string;
  kind: JobRow['kind'];
  scannerId: string;
  createdByType: JobRow['createdByType'];
  createdById: string;
  createdByName: string;
  creatorEpoch: string;
  passId: string | null;
  tagId: string | null;
  binding: JobRow['binding'];
  lock: JobRow['lock'];
  targetCount: number;
  compact: boolean;
  keysetId?: string | null;
  now: number;
}

/** The insert is the CAS: the partial unique index lets one live job per device through. */
export function addJobInsert(g: Grant, j: NewJob): void {
  g.insertSelect(
    'nfc_tag_jobs',
    [
      'id',
      'kind',
      'state',
      'scanner_id',
      'created_by_type',
      'created_by_id',
      'created_by_name',
      'creator_epoch',
      'pass_id',
      'tag_id',
      'binding',
      'lock',
      'target_count',
      'compact',
      'keyset_id',
      'created_at',
    ],
    [
      j.id,
      j.kind,
      'pending',
      j.scannerId,
      j.createdByType,
      j.createdById,
      j.createdByName,
      j.creatorEpoch,
      j.passId,
      j.tagId,
      j.binding,
      j.lock,
      j.targetCount,
      j.compact ? 1 : 0,
      j.keysetId ?? null,
      j.now,
    ],
    { returning: ['id'] },
  );
}

export interface JobEnd {
  state: 'done' | 'failed' | 'cancelled' | 'expired';
  by: 'creator' | 'device' | 'system';
  at: number;
  errorCode?: string | null;
}

/** Ends the job as it was observed; a job that moved meanwhile matches nothing. */
export function addJobEnd(
  g: Grant,
  job: Pick<JobRow, 'id' | 'state' | 'shownAt' | 'lastDeviceAt'>,
  end: JobEnd,
  pinActivity = false,
): void {
  g.update('nfc_tag_jobs', {
    set: {
      state: end.state,
      ended_at: end.at,
      ended_by: end.by,
      error_code: end.errorCode ?? null,
    },
    where: {
      id: job.id,
      state: job.state,
      ...(pinActivity ? { shown_at: job.shownAt, last_device_at: job.lastDeviceAt } : {}),
    },
  });
}

export function addJobShown(g: Grant, id: string, now: number): void {
  g.update('nfc_tag_jobs', {
    set: { state: 'active', shown_at: now, last_device_at: now },
    where: { id, state: 'pending' },
  });
}

export function addJobTakeOver(g: Grant, job: Pick<JobRow, 'id' | 'state'>): void {
  g.update('nfc_tag_jobs', { set: { take_over: 1 }, where: { id: job.id, state: job.state } });
}

/** The job is still the live row the caller read. */
export const jobStillLive = (job: Pick<JobRow, 'id' | 'state'>): Check =>
  exactlyOne('nfc_tag_jobs', { id: job.id, state: job.state }, undefined, 'stale');

/**
 * D15: a device change (type switch, revoke, re-pair, replacement) cancels the device's live job in the caller's own
 * grant, with its audit row (system actor). The grant must name `nfc_tag_jobs` in its tables. The job is read
 * first; the audit row and the end are both pinned to that job and its state, so a job that moved meanwhile gets
 * neither, and no row is audited that was not ended.
 */
export async function cancelDeviceTagJobs(
  ctx: ServiceContext,
  g: Grant,
  input: { orgId: string; mode: Mode; scannerId: string; reason: string; now: number },
): Promise<JobRow | null> {
  const job = await liveJobOf(ctx.env.DB, input.orgId, input.mode, input.scannerId);
  if (job) cancelLiveTagJob(ctx, g, job, input.reason, input.now);
  return job;
}

/** The cancel for a job the caller already read: the audit row and the end, both pinned to that job and its state. */
export function cancelLiveTagJob(
  ctx: ServiceContext,
  g: Grant,
  job: JobRow,
  reason: string,
  now: number,
): void {
  grantedAudit(
    g,
    ctx,
    {
      orgId: job.orgId,
      actorType: 'system',
      actorId: null,
      action: 'tag.job.cancelled',
      targetType: 'tag_job',
      targetId: job.id,
      detail: { jobId: job.id, scannerId: job.scannerId, kind: job.kind, reason },
    },
    [exists('nfc_tag_jobs', { id: job.id, state: job.state })],
  );
  addJobEnd(g, job, { state: 'cancelled', by: 'system', at: now, errorCode: reason });
}

/** How a live job ends when it is read: lapsed, or its creator lost authority. None while it stands. */
export async function settleEnd(
  ctx: ServiceContext,
  job: JobRow,
): Promise<{ lost: boolean; end: JobEnd } | null> {
  if (job.state !== 'pending' && job.state !== 'active') return null;
  const now = ctx.clock.now();
  const lost = await creatorLost(ctx.env.DB, job, now);
  if (!lost && jobExpiresAt(job) > now) return null;
  return {
    lost,
    end: {
      state: lost ? 'failed' : await lapsedState(ctx.env.DB, job),
      by: 'system',
      at: now,
      errorCode: lost ? 'TAG_JOB_REVOKED' : null,
    },
  };
}

/**
 * Evaluates a live job lazily: a lapsed or orphaned one is ended by a CAS, in a grant `mk` builds under the
 * reader's own principal. Returns the row as it stands afterwards.
 */
export async function settleJob(
  ctx: ServiceContext,
  job: JobRow,
  mk: () => Grant,
): Promise<JobRow> {
  const ended = await settleEnd(ctx, job);
  if (!ended) return job;
  const g = mk();
  addJobEnd(g, job, ended.end, true);
  await g.commit();
  return (await jobRow(ctx.env.DB, job.orgId, job.mode, job.id)) ?? job;
}

/** One item of the job is done; the last one ends it (partial counts stay on a job that is aborted). */
export function addJobItemDone(
  g: Grant,
  job: Pick<JobRow, 'id' | 'targetCount'>,
  now: number,
): void {
  g.update('nfc_tag_jobs', {
    inc: ['done_count'],
    where: { id: job.id, ended_at: null, done_count: lt(job.targetCount) },
  });
  g.update('nfc_tag_jobs', {
    set: { state: 'done', ended_at: now, ended_by: 'device' },
    where: { id: job.id, ended_at: null, done_count: gte(job.targetCount) },
  });
}
