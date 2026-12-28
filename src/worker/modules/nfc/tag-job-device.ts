import type { ScanTagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { grant } from '../../platform/authority.ts';
import { type Check, exactlyOne } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { AppError, ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from '../scan/authority-checks.ts';
import type { ScanActor } from '../scan/guard.ts';
import { scannerRefusal } from '../scan/scanner-credential-lost.ts';
import { tagsEnabled } from './policy.ts';
import { selectedImage, stillSelected } from './repo-record-write.ts';
import { creatorStands } from './repo-tag-creator.ts';
import {
  isLiveJob,
  type JobRow,
  jobExpiresAt,
  jobFacts,
  jobRow,
  liveJobOf,
  scanDeviceLive,
} from './repo-tag-jobs.ts';
import {
  addJobEnd,
  addJobShown,
  JOB_CODES,
  JOB_TABLES,
  type JobPurpose,
  settleJob,
} from './repo-tag-jobs-write.ts';
import { jobNotFound } from './tag-jobs-view.ts';

/** The scanner's id, for a device that is one; a key, a terminal or a bare session has no job. */
function scannerOf(actor: ScanActor): string {
  if (actor.principal !== 'scanner' || !actor.scanner)
    throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  return actor.scanner.id;
}

function scanJobGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  purpose: JobPurpose,
  checks: Check[] = [],
) {
  return grant(ctx, {
    purpose,
    principal: scanPrincipal(actor),
    checks: [
      ...scanCapabilityChecks(actor),
      ...scanActorChecks(actor, { now: ctx.clock.now() }),
      ...checks,
    ],
    codes: JOB_CODES,
    tables: [...JOB_TABLES],
  });
}

/** A refusal is the scanner's own (revoked, replaced) or the job's; both are logged by their stable code. */
export async function jobGuarded<T>(
  ctx: ServiceContext,
  actor: ScanActor,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const refusal = await scannerRefusal(ctx, actor, error);
    if (refusal instanceof AppError)
      ctx.log.warn('scan.tag.job.refused', { orgId: actor.orgId, code: refusal.code });
    throw refusal;
  }
}

/** The job is this device's, in its org and mode, and the device is still a live scan device. Any other id answers the same 404. */
export async function ownJob(ctx: ServiceContext, actor: ScanActor, id: string): Promise<JobRow> {
  const scannerId = scannerOf(actor);
  if (!(await scanDeviceLive(ctx.env.DB, actor.orgId, actor.mode, scannerId))) throw jobNotFound();
  const job = await jobRow(ctx.env.DB, actor.orgId, actor.mode, id);
  if (!job || job.scannerId !== scannerId) throw jobNotFound();
  return job;
}

export const settle = (ctx: ServiceContext, actor: ScanActor, job: JobRow) =>
  settleJob(ctx, job, () => scanJobGrant(ctx, actor, 'org_mode.nfc.tag.job_settle'));

const initials = (name: string | null): string | null => {
  const letters = (name ?? '')
    .split(/\s+/)
    .map((w) => [...w][0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 4);
  return letters === '' ? null : letters;
};

async function deviceView(ctx: ServiceContext, job: JobRow): Promise<ScanTagJob> {
  const facts = await jobFacts(ctx.env.DB, job);
  return {
    id: job.id,
    kind: job.kind,
    state: job.state,
    passTitle: facts.passTitle,
    tagHint: facts.tagHint,
    holderInitials: job.binding === 'user' ? initials(facts.holderName) : null,
    binding: job.binding,
    lock: job.lock,
    targetCount: job.targetCount,
    doneCount: job.doneCount,
    requestedByName: job.createdByName || null,
    expiresAt: jobExpiresAt(job),
    takeOver: job.takeOver,
    ...(job.compact ? { compact: true as const } : {}),
  };
}

export const isLive = isLiveJob;

function readyImage(ctx: ServiceContext, job: JobRow) {
  return job.compact ? selectedImage(ctx.env.DB, job, ctx.clock.now()) : undefined;
}

/** The device's live job, or none. A lapsed job, or one whose creator lost authority, is ended and reads as none. */
export function currentTagJob(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<{ job: ScanTagJob | null }> {
  return jobGuarded(ctx, actor, async () => {
    const scannerId = scannerOf(actor);
    if (!(await tagsEnabled(ctx, actor.orgId))) return { job: null };
    if (!(await scanDeviceLive(ctx.env.DB, actor.orgId, actor.mode, scannerId)))
      return { job: null };
    const live = await liveJobOf(ctx.env.DB, actor.orgId, actor.mode, scannerId);
    if (!live) return { job: null };
    const job = await settle(ctx, actor, live);
    if (!isLive(job) || (await readyImage(ctx, job)) === null) return { job: null };
    return { job: await deviceView(ctx, job) };
  });
}

/** The device shows the job: pending becomes active and the idle clock starts. Shown again is the same job. */
export function shownTagJob(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<ScanTagJob> {
  return jobGuarded(ctx, actor, async () => {
    const job = await settle(ctx, actor, await ownJob(ctx, actor, id));
    if (!isLive(job)) throw new ConflictError('This job has ended.', 'TAG_JOB_ENDED');
    const image = await readyImage(ctx, job);
    if (image === null) throw new ConflictError('The record is not ready.', 'TAG_JOB_MISMATCH');
    if (job.state === 'pending') {
      const g = scanJobGrant(ctx, actor, 'org_mode.nfc.tag.job_shown', [
        ...(image
          ? [
              ...creatorStands(job, ctx.clock.now()),
              stillSelected(job, image, ctx.clock.now(), 'pending'),
            ]
          : []),
        exactlyOne(
          'nfc_tag_jobs',
          { id, state: 'pending', scanner_id: job.scannerId },
          undefined,
          'stale',
        ),
      ]);
      addJobShown(g, id, ctx.clock.now());
      await g.commit();
    }
    return deviceView(ctx, (await jobRow(ctx.env.DB, job.orgId, job.mode, id)) ?? job);
  });
}

/** The device turns the job down, or stops it. An ended job is returned as it is. */
export function cancelTagJobOnDevice(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<ScanTagJob> {
  return jobGuarded(ctx, actor, async () => {
    const job = await settle(ctx, actor, await ownJob(ctx, actor, id));
    if (!isLive(job)) return deviceView(ctx, job);
    const g = scanJobGrant(ctx, actor, 'org_mode.nfc.tag.job_device_cancel', [
      exactlyOne(
        'nfc_tag_jobs',
        { id, state: job.state, scanner_id: job.scannerId },
        undefined,
        'stale',
      ),
    ]);
    addJobEnd(g, job, { state: 'cancelled', by: 'device', at: ctx.clock.now() });
    grantedAudit(
      g,
      ctx,
      {
        orgId: actor.orgId,
        actorType: 'device',
        actorId: job.scannerId,
        action: 'tag.job.cancelled',
        targetType: 'tag_job',
        targetId: id,
        detail: { jobId: id, scannerId: job.scannerId, kind: job.kind },
      },
      [exists('nfc_tag_jobs', { id, state: 'cancelled' })],
    );
    await g.commit();
    return deviceView(ctx, (await jobRow(ctx.env.DB, job.orgId, job.mode, id)) ?? job);
  });
}
