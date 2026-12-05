import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { enqueueCustomerClose } from './repo-outbox.ts';
import { closePeriod } from './repo-periods.ts';
import { type BillingBy, billingGrant, ow } from './repo-plan-change-write.ts';
import { insertStatement, type NewStatement } from './repo-statement-write.ts';

export interface CloseWrite {
  orgId: string;
  by: BillingBy;
  activeId: string;
  scheduledSubId: string | null;
  activePurchaseIds: string[];
  scheduledPurchaseIds: string[];
  accountRevision: number;
  now: number;
  audit: AuditEntry;
  /** The final statement and the open period it closes. A period that was never seeded has none to close. */
  statement: NewStatement;
  period: { startMs: number; revision: number } | null;
}

/** Everything ends now, and what was scheduled goes. The account stays: it holds the history. */
export async function writeClose(ctx: ServiceContext, w: CloseWrite): Promise<void> {
  const g = billingGrant(ctx, w.orgId, w.by, 'close');
  for (const id of w.scheduledPurchaseIds)
    g.delete('billing_purchases', { where: { id, ...ow(w), status: 'scheduled' } });
  if (w.scheduledSubId)
    g.delete('billing_subscriptions', {
      where: { id: w.scheduledSubId, ...ow(w), status: 'scheduled' },
    });
  for (const id of w.activePurchaseIds)
    g.update('billing_purchases', {
      set: { status: 'ended', ends_at: w.now },
      where: { id, ...ow(w), status: 'active' },
      require: 'one',
    });
  g.update('billing_subscriptions', {
    set: { status: 'ended', ends_at: w.now },
    where: { id: w.activeId, ...ow(w), status: 'active' },
    require: 'one',
  });
  g.update('billing_accounts', {
    set: { billable: 0, updated_at: w.now },
    inc: ['revision'],
    where: { ...ow(w), revision: w.accountRevision },
    require: 'one',
  });
  insertStatement(g, w.statement, ctx.ids.id);
  if (w.period)
    closePeriod(g, {
      ...w.period,
      statementId: w.statement.id,
      now: w.now,
      ...(w.by.kind === 'platform' ? { orgId: w.orgId } : {}),
    });
  enqueueCustomerClose(g, ctx, w, w.by.kind === 'platform');
  grantedAudit(g, ctx, w.audit);
  await g.commit();
}
