import type { Mode } from '../../../shared/contracts/common.ts';
import type { TagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type JobRow, jobExpiresAt, jobFacts, jobRow } from './repo-tag-jobs.ts';

export const jobNotFound = () => new NotFoundError('Job not found.', 'TAG_JOB_NOT_FOUND');

/** The Console's and API's view of a job. */
export async function jobView(ctx: ServiceContext, job: JobRow): Promise<TagJob> {
  const facts = await jobFacts(ctx.env.DB, job);
  return {
    id: job.id,
    kind: job.kind,
    state: job.state,
    mode: job.mode,
    deviceId: job.scannerId,
    deviceName: job.scannerName,
    passId: job.passId,
    passTitle: facts.passTitle,
    tagId: job.tagId,
    keysetId: job.keysetId,
    binding: job.binding,
    lock: job.lock,
    targetCount: job.targetCount,
    ...(job.compact ? { compact: true as const } : {}),
    doneCount: job.doneCount,
    hints: facts.hints,
    tagHint: facts.tagHint,
    createdAt: job.createdAt,
    expiresAt: jobExpiresAt(job),
    shownAt: job.shownAt,
    lastDeviceAt: job.lastDeviceAt,
    endedAt: job.endedAt,
    endedBy: job.endedBy,
    errorCode: job.errorCode as TagJob['errorCode'],
    lastItem: facts.lastItem,
    takeOver: job.takeOver,
  };
}

/** A job of this org and mode; another tenant's, and another mode's (D14), read as none. */
export async function jobIn(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<JobRow> {
  const job = await jobRow(ctx.env.DB, orgId, mode, id);
  if (!job || job.orgId !== orgId || job.mode !== mode) throw jobNotFound();
  return job;
}
