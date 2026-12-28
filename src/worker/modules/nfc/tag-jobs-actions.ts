import type { TagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { exists } from '../../platform/authority-cond.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { activeRecordId } from './repo-record-write.ts';
import { type JobRow, jobExpiresAt, jobRow } from './repo-tag-jobs.ts';
import {
  addJobEnd,
  addJobTakeOver,
  type JobPurpose,
  jobStillLive,
  settleEnd,
  settleJob,
  tenantJobGrant,
} from './repo-tag-jobs-write.ts';
import { creatorAuditActor } from './tag-job-creator.ts';
import { ringTagJob } from './tag-job-ring.ts';
import { jobIn, jobView } from './tag-jobs-view.ts';
import { commitTag } from './tags.ts';

const live = (job: JobRow) => job.state === 'pending' || job.state === 'active';

/** The job as it stands now: a lapsed one, or one whose creator lost authority, is ended first. */
async function settled(ctx: ServiceContext, a: TenantPassWrite, id: string): Promise<JobRow> {
  const job = await jobIn(ctx, a.orgId, a.mode, id);
  if (a.kind === 'api_key' && a.limited) {
    // A key limited to templates holds no grant on the job table: it reads the lapse, and the next reader writes it.
    const ended = await settleEnd(ctx, job);
    return ended
      ? {
          ...job,
          state: ended.end.state,
          endedBy: 'system',
          endedAt: ended.end.at,
          errorCode: ended.end.errorCode ?? null,
        }
      : job;
  }
  return settleJob(ctx, job, () => tenantJobGrant(ctx, 'org_mode.nfc.tag.job_settle', a));
}

export async function getTagJob(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
): Promise<TagJob> {
  const job = await settled(ctx, a, id);
  const view = await jobView(ctx, job);
  const recordId = await activeRecordId(ctx.env.DB, job, a, ctx.clock.now());
  return recordId ? { ...view, recordId } : view;
}

function jobAudited(
  ctx: ServiceContext,
  a: TenantPassWrite,
  job: JobRow,
  purpose: JobPurpose,
  action: 'tag.job.cancelled' | 'tag.job.taken_over',
  after: Record<string, unknown>,
) {
  const g = tenantJobGrant(ctx, purpose, a, [jobStillLive(job)]);
  grantedAudit(
    g,
    ctx,
    {
      orgId: a.orgId,
      ...creatorAuditActor(a),
      action,
      targetType: 'tag_job',
      targetId: job.id,
      detail: { jobId: job.id, scannerId: job.scannerId, kind: job.kind },
    },
    [exists('nfc_tag_jobs', { id: job.id, ...after })],
  );
  return g;
}

/** Stops a live job; the device is told so it stops asking for tags. An ended job is returned as it is. */
export async function cancelTagJob(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
): Promise<TagJob> {
  const job = await settled(ctx, a, id);
  if (!live(job)) return jobView(ctx, job);
  const g = jobAudited(ctx, a, job, 'org_mode.nfc.tag.job_cancel', 'tag.job.cancelled', {
    state: 'cancelled',
  });
  // The actor kind: the creator itself, or another member of the org ending it for the creator (contract has no 'console').
  const byCreator = creatorAuditActor(a).actorId === job.createdById;
  addJobEnd(g, job, {
    state: 'cancelled',
    by: byCreator ? 'creator' : 'system',
    at: ctx.clock.now(),
  });
  await commitTag(g);
  await ringTagJob(
    ctx,
    { orgId: job.orgId, mode: job.mode, scannerId: job.scannerId },
    { id, cancelled: true },
  );
  return jobView(ctx, (await jobRow(ctx.env.DB, job.orgId, job.mode, id)) ?? job);
}

/** Asks the device to leave a busy scan for this job. The time counts against the 90 s a pending job has. */
export async function takeOverTagJob(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
): Promise<TagJob> {
  const job = await settled(ctx, a, id);
  if (!live(job)) throw new ConflictError('This job has ended.', 'TAG_JOB_ENDED');
  if (!job.takeOver) {
    const g = jobAudited(ctx, a, job, 'org_mode.nfc.tag.job_take_over', 'tag.job.taken_over', {
      take_over: 1,
    });
    addJobTakeOver(g, job);
    await commitTag(g);
  }
  await ringTagJob(
    ctx,
    { orgId: job.orgId, mode: job.mode, scannerId: job.scannerId },
    { id, expiresAt: jobExpiresAt(job), takeOver: true },
  );
  return jobView(ctx, (await jobRow(ctx.env.DB, job.orgId, job.mode, id)) ?? job);
}
