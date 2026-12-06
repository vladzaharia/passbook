import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { liveJobOf } from '../nfc/repo-tag-jobs.ts';
import { cancelDeviceTagJobs } from '../nfc/repo-tag-jobs-write.ts';
import { ringTagJob } from '../nfc/tag-job-ring.ts';

/** The grant must name this table when it calls `cancelJobsOnDeviceChange`. */
export const TAG_JOB_TABLE = 'nfc_tag_jobs';

export type DeviceChange =
  | 'DEVICE_TYPE_CHANGED'
  | 'DEVICE_REVOKED'
  | 'DEVICE_REPAIRED'
  | 'DEVICE_REPLACED';

export interface CancelledJob {
  orgId: string;
  mode: Mode;
  scannerId: string;
  jobId: string;
}

/**
 * D15: ends each device's live tag job in the caller's own grant, with its audit row. Returns the jobs it ended,
 * for `ringCancelledJobs` after the commit.
 */
export async function cancelJobsOnDeviceChange(
  ctx: ServiceContext,
  g: Grant,
  orgId: string,
  mode: Mode,
  scannerIds: readonly string[],
  reason: DeviceChange,
): Promise<CancelledJob[]> {
  const cancelled: CancelledJob[] = [];
  const now = ctx.clock.now();
  for (const scannerId of scannerIds) {
    const job = await liveJobOf(ctx.env.DB, orgId, mode, scannerId);
    if (!job) continue;
    await cancelDeviceTagJobs(ctx, g, { orgId, mode, scannerId, reason, now });
    cancelled.push({ orgId, mode, scannerId, jobId: job.id });
  }
  return cancelled;
}

/** D15 on a redeem: the re-paired id and any replaced device end their live tag job in the redeem grant. */
export async function cancelOnRedeem(
  ctx: ServiceContext,
  g: Grant,
  hit: { id: string; orgId: string; mode: Mode; replacesId?: string | null },
): Promise<CancelledJob[]> {
  return [
    ...(await cancelJobsOnDeviceChange(ctx, g, hit.orgId, hit.mode, [hit.id], 'DEVICE_REPAIRED')),
    ...(hit.replacesId
      ? await cancelJobsOnDeviceChange(
          ctx,
          g,
          hit.orgId,
          hit.mode,
          [hit.replacesId],
          'DEVICE_REPLACED',
        )
      : []),
  ];
}

/** After the commit: tells each device its job is gone. A ring that fails is logged by the ring; the row is the truth. */
export async function ringCancelledJobs(
  ctx: ServiceContext,
  jobs: readonly CancelledJob[],
): Promise<void> {
  for (const j of jobs)
    await ringTagJob(
      ctx,
      { orgId: j.orgId, mode: j.mode, scannerId: j.scannerId },
      { id: j.jobId, cancelled: true },
    );
}
