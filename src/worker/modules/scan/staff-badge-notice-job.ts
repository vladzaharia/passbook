import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { getPass } from '../passes/repo-read-pass.ts';

/**
 * Files a staff-badge notice of a Test pass in the Test inbox. A request cannot queue mail for a
 * holder or an admin it does not act for, so it sends this job and the queue queues the capture.
 */
export async function handleBadgeNoticeTest(
  job: JobOf<'badge.notice_test'>,
  ctx: ServiceContext,
): Promise<void> {
  const pass = await getPass(ctx.env.DB, job.passId);
  if (!pass || pass.orgId !== job.orgId || pass.mode !== 'test') return;
  await enqueuePassEmail(ctx, {
    passId: pass.id,
    to: job.to,
    attach: false,
    expected: pass,
    badgeNotice: job.notice,
  });
}
