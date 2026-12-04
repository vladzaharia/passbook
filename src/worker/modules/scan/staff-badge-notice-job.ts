import type { JobOf } from '../../jobs/types.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { getPass } from '../passes/repo-read-pass.ts';

/**
 * Files a staff-badge notice of a Test pass in the Test inbox. A request cannot queue mail for a
 * holder it does not act for, so it sends this job and the queue queues the capture. The job names
 * the audience, not an address: the holder's address is read here. Admin copies are never filed.
 */
export async function handleBadgeNoticeTest(
  job: JobOf<'badge.notice_test'>,
  ctx: ServiceContext,
): Promise<void> {
  const { notice } = job;
  if (notice.audience !== 'holder') return;
  const pass = await getPass(ctx.env.DB, job.passId);
  if (!pass || pass.orgId !== job.orgId || pass.mode !== 'test' || !pass.holderEmail) return;
  // At-least-once delivery: a replay finds the row of the first run.
  if (notice.messageId) {
    const done = await first<{ id: string }>(
      ctx.env.DB,
      `SELECT id FROM outbox WHERE pass_id = ? AND kind = 'email'
         AND json_extract(payload, '$.badgeNotice.messageId') = ?`,
      [pass.id, notice.messageId],
    );
    if (done) return;
  }
  await enqueuePassEmail(ctx, {
    passId: pass.id,
    to: pass.holderEmail,
    attach: false,
    expected: pass,
    badgeNotice: notice,
  });
}
