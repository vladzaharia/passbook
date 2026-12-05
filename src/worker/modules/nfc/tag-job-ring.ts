import type { Mode } from '../../../shared/contracts/common.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanHub } from '../scan/live.ts';

export type TagJobRing =
  | { id: string; expiresAt: number; takeOver?: true }
  | { id: string; cancelled: true };

interface JobHub {
  tagJob?: (input: {
    orgId: string;
    mode: Mode;
    scannerId: string;
    job: TagJobRing;
    now?: number;
  }) => Promise<number>;
}

/**
 * The seam CW-S1b fills: rings the device's hub with `{tagJob}`. Until `scanHub().tagJob` exists this is a no-op
 * that answers `unwired`, so a create is not cancelled for an unreachable device. A hub that throws answers `failed`;
 * the job row stays the truth either way.
 */
export async function ringTagJob(
  ctx: ServiceContext,
  job: { orgId: string; mode: Mode; scannerId: string },
  message: TagJobRing,
): Promise<'unwired' | 'failed' | number> {
  try {
    const hub = scanHub(ctx, job.orgId, job.mode) as unknown as JobHub;
    if (typeof hub.tagJob !== 'function') return 'unwired';
    return await hub.tagJob({ ...job, job: message, now: ctx.clock.now() });
  } catch {
    ctx.log.warn('tag.job.ring_failed', { orgId: job.orgId, code: 'TAG_JOB_RING_FAILED' });
    return 'failed';
  }
}
