import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant } from '../../platform/authority.ts';
import { notExists } from '../../platform/authority-cond.ts';
import { inList } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { liveJobsOf } from '../nfc/repo-tag-jobs.ts';
import { cancelLiveTagJob } from '../nfc/repo-tag-jobs-write.ts';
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

/** The refusal a grant already maps for a device that moved under it. */
export type ConflictReason = 'lineage' | 'stale';

/**
 * D15: ends each device's live tag job in the caller's own grant, with its audit row. The jobs are read once for
 * the whole batch. Returns the jobs it ended, for `ringCancelledJobs` after the commit.
 *
 * With `conflict`, the batch also asserts that no pending or active job is left for any of the devices, so a job
 * that `shown` moved, or a create that landed, between the read and the commit refuses the change under the
 * caller's own conflict code. A revoke passes none: it is absolute, and `scanDeviceLive` refuses the job anyway.
 */
export async function cancelJobsOnDeviceChange(
  ctx: ServiceContext,
  g: Grant,
  orgId: string,
  mode: Mode,
  scannerIds: readonly string[],
  reason: DeviceChange,
  conflict?: ConflictReason,
): Promise<CancelledJob[]> {
  const now = ctx.clock.now();
  const jobs = scannerIds.length ? await liveJobsOf(ctx.env.DB, orgId, mode, scannerIds) : [];
  for (const job of jobs) cancelLiveTagJob(ctx, g, job, reason, now);
  if (conflict)
    for (let i = 0; i < scannerIds.length; i += 20)
      g.assert(conflict, [
        notExists('nfc_tag_jobs', {
          scanner_id: inList(scannerIds.slice(i, i + 20) as string[]),
          state: inList(['pending', 'active']),
        }),
      ]);
  return jobs.map((j) => ({ orgId, mode, scannerId: j.scannerId, jobId: j.id }));
}

/** D15 on a redeem: the re-paired id and any replaced device end their live tag job in the redeem grant. */
export async function cancelOnRedeem(
  ctx: ServiceContext,
  g: Grant,
  hit: { id: string; orgId: string; mode: Mode; replacesId?: string | null },
): Promise<CancelledJob[]> {
  return [
    ...(await cancelJobsOnDeviceChange(
      ctx,
      g,
      hit.orgId,
      hit.mode,
      [hit.id],
      'DEVICE_REPAIRED',
      'lineage',
    )),
    ...(hit.replacesId
      ? await cancelJobsOnDeviceChange(
          ctx,
          g,
          hit.orgId,
          hit.mode,
          [hit.replacesId],
          'DEVICE_REPLACED',
          'lineage',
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
