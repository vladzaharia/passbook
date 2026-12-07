import type { Mode } from '../../../shared/contracts/common.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanHub } from '../scan/live.ts';

export type TagJobRing =
  | { id: string; expiresAt: number; takeOver?: true }
  | { id: string; cancelled: true };

/**
 * Rings the device's hub with `{tagJob}` and answers how many sockets it reached. A hub that throws answers
 * `failed`; the job row stays the truth either way.
 */
export async function ringTagJob(
  ctx: ServiceContext,
  job: { orgId: string; mode: Mode; scannerId: string },
  message: TagJobRing,
): Promise<'failed' | number> {
  try {
    return await scanHub(ctx, job.orgId, job.mode).tagJob({
      ...job,
      job: message,
      now: ctx.clock.now(),
    });
  } catch {
    ctx.log.warn('tag.job.ring_failed', { orgId: job.orgId, code: 'TAG_JOB_RING_FAILED' });
    return 'failed';
  }
}
