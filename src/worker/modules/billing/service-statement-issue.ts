import type { PlatformStatementDetailDto } from '../../../shared/contracts/billing-statement-actions.ts';
import type { Actor } from '../../platform/actor.ts';
import { first } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { commitIssue } from './repo-statement-actions.ts';
import { statementDetail } from './service-statement-reads.ts';
import { allow, seenStatement } from './service-statement-review.ts';

/**
 * Issues an approved statement. A total of zero has nothing to collect: it is paid at once and nothing goes to the
 * provider. Any other total is issued and queued for the provider (submit, then finalize).
 */
export async function issueStatement(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: { revision: number },
): Promise<PlatformStatementDetailDto> {
  const row = await seenStatement(ctx, orgId, sid, input.revision);
  allow(row, 'issue');
  const now = ctx.clock.now();
  const zero = row.total_minor === 0;
  const to = zero ? 'paid' : 'issued';
  let outbox: { provider: string } | undefined;
  if (!zero) {
    const account = await first<{ provider: string }>(
      ctx.env.DB,
      'SELECT provider FROM billing_accounts WHERE org_id = ?',
      [orgId],
    );
    if (!account)
      throw new ConflictError('The organization has no billing account.', 'STATEMENT_CONFLICT');
    outbox = { provider: account.provider };
  }
  await commitIssue(
    ctx,
    admin,
    {
      orgId,
      id: sid,
      action: 'issue',
      from: 'approved',
      to,
      revision: row.revision,
      totalMinor: row.total_minor,
      now,
      set: zero ? { issued_at: now, settled_at: now } : { issued_at: now },
      ...(outbox ? { outbox } : {}),
    },
    {
      actorType: admin.actorType,
      actorId: admin.actorId,
      orgId,
      action: 'billing.statement_issue',
      targetType: 'billing_statement',
      targetId: sid,
      detail: {
        kind: row.kind,
        fromStatus: 'approved',
        toStatus: to,
        fromRevision: row.revision,
        toRevision: row.revision + 1,
        totalMinor: row.total_minor,
      },
    },
  );
  ctx.log.info('billing.statement_issue', { orgId, code: to });
  if (outbox) ctx.waitUntil(ctx.env.JOBS.send({ kind: 'billing.outbox', orgId }));
  return statementDetail(ctx, orgId, sid);
}
