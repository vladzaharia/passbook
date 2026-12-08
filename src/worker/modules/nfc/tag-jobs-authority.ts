import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from '../scan/authority-checks.ts';
import { refuseRelay } from './program-relay.ts';
import { reportedCapabilities } from './repo-program-device.ts';
import type { ProgramAuthority } from './repo-programs.ts';
import { creatorStands } from './repo-tag-creator.ts';
import { type JobRow, jobRow } from './repo-tag-jobs.ts';
import { writeById } from './repo-tag-writes.ts';
import { creatorMayOpenForeign } from './tag-job-creator.ts';
import { keyDeviceFence } from './tag-keying-fence.ts';
import type { WriteAuthority } from './tag-write-authority.ts';
import { writeNotFound } from './tag-writes.ts';

/**
 * What a device may do for one tag job: one authority for the write and the rekey kinds, built from the live
 * device and the job row. The creator authorised the target, binding, lock and count when the job was made, so
 * the device's own staff role grants nothing more and asks for nothing: the job row is the only source.
 */
export type JobTagAuthority = WriteAuthority &
  ProgramAuthority & { jobId: string; jobKind: JobRow['kind'] };

/**
 * `live` pins the job's state in the grant, so a start on a job that ended or moved changes nothing. A
 * `complete` or an `abort` passes `live: false`: the item's hold, not the job, decides it (L8).
 * A rekey also needs a native app (`native.platform` in the device's fresh report), over any reader transport.
 */
export async function jobTagAuthority(
  ctx: ServiceContext,
  actor: ScanActor,
  job: JobRow,
  options: { live: boolean; transport?: string | null },
): Promise<JobTagAuthority> {
  const { scanner, orgId } = actor;
  if (actor.terminal || actor.apiKeyId || !scanner || scanner.id !== job.scannerId)
    throw refuseRelay(ctx, orgId, 'device');
  if (!isStaffDeviceRole(scanner.deviceRole)) throw refuseRelay(ctx, orgId, 'device');
  if (job.kind === 'rekey') {
    const report = await reportedCapabilities(
      ctx.env.DB,
      orgId,
      scanner.id,
      actor.mode,
      ctx.clock.now(),
    );
    if (!report?.native?.platform) throw refuseRelay(ctx, orgId, 'platform');
  }
  if (job.kind === 'key') await keyDeviceFence(ctx, actor, orgId, scanner.id, options.transport);
  const admin = actor.principal === 'admin';
  return {
    orgId,
    mode: actor.mode,
    principal: scanPrincipal(actor),
    checks: [
      ...scanCapabilityChecks(actor),
      ...scanActorChecks(actor, { now: ctx.clock.now() }),
      ...(options.live
        ? [
            exactlyOne('nfc_tag_jobs', { id: job.id, state: job.state }, undefined, 'stale'),
            ...creatorStands(job, ctx.clock.now()),
          ]
        : []),
    ],
    actor: {
      type: 'scanner',
      id: scanner.id,
      staffId: actor.staff?.id ?? null,
      userId: admin ? actor.actor.id : null,
    },
    scannerId: scanner.id,
    mayLockForever: job.lock === 'permanent',
    // Seals of this job always; the rest by the creator's rights and the job's target (§4.1), never the staff's role.
    mayOpenPasswords: true,
    passwords: {
      foreign: creatorMayOpenForeign(job.creatorEpoch),
      passId: job.passId,
      cap: job.kind === 'spares' ? Math.max(0, job.targetCount - job.doneCount) : 1,
    },
    // The device's own setting now, not the job's: a device set to `never` after the job was made binds nothing (D11).
    rights: {
      assign: actor.settings.tags?.assign !== 'never',
      assignAll: (actor.settings.tags?.assignAll ?? 'manager') !== 'never',
    },
    creator: { type: job.createdByType, id: job.createdById },
    limited: false,
    source: 'scanner',
    relay: { platform: 'device', transport: options.transport ?? '' },
    manager: false,
    jobId: job.id,
    jobKind: job.kind,
    ...(job.kind === 'key' && job.keysetId ? { keysetId: job.keysetId } : {}),
  };
}

const JOB_ACTOR = /^job:([^:]+):scanner:(.+)$/;

/**
 * The authority of a started write's `complete` or `abort`: the job the hold was started under, whatever state
 * it is in now (L8). A write that no job started, another device's, and another tenant's all read as no write.
 */
export async function writeJobAuthority(
  ctx: ServiceContext,
  actor: ScanActor,
  writeId: string,
): Promise<JobTagAuthority> {
  const { scanner } = actor;
  if (actor.terminal || actor.apiKeyId || !scanner)
    throw new ForbiddenError('Write tags on a scanner.', 'TAG_SCANNER_ONLY');
  const write = await writeById(ctx.env.DB, actor.orgId, actor.mode, writeId);
  const owner = write ? JOB_ACTOR.exec(write.actorKey) : null;
  if (!owner || owner[2] !== scanner.id) throw writeNotFound();
  const job = await jobRow(ctx.env.DB, actor.orgId, actor.mode, owner[1] ?? '');
  if (!job || job.scannerId !== scanner.id) throw writeNotFound();
  return jobTagAuthority(ctx, actor, job, { live: false });
}
