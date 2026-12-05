import type { Mode } from '../../../shared/contracts/common.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { type Check, exactlyOne } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { creatorLost } from './tag-job-authority.ts';
import { jobExpiresAt, type JobRow, jobRow, lapsedState } from './repo-tag-jobs.ts';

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
 * D15: a device change cancels the device's live job in the caller's own grant (the type switch, revoke,
 * re-pair or replacement). The grant must name `nfc_tag_jobs` in its tables. At most one of the two
 * statements matches (one live job per device), and none when the device has no job.
 */
export function cancelDeviceTagJobs(
  g: Grant,
  input: { orgId: string; mode: Mode; scannerId: string; reason: string; now: number },
): void {
  for (const state of ['pending', 'active'] as const)
    g.update('nfc_tag_jobs', {
      set: {
        state: 'cancelled',
        ended_at: input.now,
        ended_by: 'system',
        error_code: input.reason,
      },
      where: { scanner_id: input.scannerId, state },
    });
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
  if (job.state !== 'pending' && job.state !== 'active') return job;
  const now = ctx.clock.now();
  const lost = await creatorLost(ctx.env.DB, job);
  const lapsed = jobExpiresAt(job) <= now;
  if (!lost && !lapsed) return job;
  const g = mk();
  addJobEnd(
    g,
    job,
    {
      state: lost ? 'failed' : await lapsedState(ctx.env.DB, job),
      by: 'system',
      at: now,
      errorCode: lost ? 'TAG_JOB_REVOKED' : null,
    },
    true,
  );
  await g.commit();
  return (await jobRow(ctx.env.DB, job.id)) ?? job;
}
