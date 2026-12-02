import { rateFinal } from '../../../shared/billing/rate/rate-month.ts';
import type { CloseBillingResultDto } from '../../../shared/contracts/billing-plan-change.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { loadChangeContext } from './plan-change-input.ts';
import { accountRow } from './repo-accounts.ts';
import { writeClose } from './repo-close-write.ts';
import { periodRow } from './repo-periods.ts';
import { scheduledPurchases, scheduledSubscription } from './repo-plan-change.ts';
import type { BillingBy } from './repo-plan-change-write.ts';
import { lastFinal } from './repo-statements.ts';
import { finalStatement } from './service-one-off.ts';

/**
 * Close ends the subscription and its add-ons now and drops what was scheduled. The final statement is the
 * period's arrears as the rater bills them: it is written with the close, which also closes the open period, so
 * the tick finds nothing left to close. If the tick closed it first, the close is refused as changed. An org
 * without billing has nothing to close: null.
 */
export async function closeOrgBilling(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  by: BillingBy,
): Promise<CloseBillingResultDto>;
export async function closeOrgBilling(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  by: BillingBy,
  options: { optional: true },
): Promise<CloseBillingResultDto | null>;
export async function closeOrgBilling(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  by: BillingBy,
  options?: { optional: true },
): Promise<CloseBillingResultDto | null> {
  if (options?.optional && !(await accountRow(ctx.env.DB, orgId))) return null;
  const c = await loadChangeContext(ctx, orgId).catch((error) => {
    if (
      options?.optional &&
      error instanceof Error &&
      'code' in error &&
      error.code === 'ORG_NOT_FOUND'
    )
      return null;
    throw error;
  });
  if (!c) return null;
  const final = rateFinal(c.input);
  const period = await periodRow(ctx.env.DB, orgId, c.period.startMs);
  const prior = await lastFinal(ctx.env.DB, orgId, c.period.month);
  const finalRow = await finalStatement(
    ctx,
    c,
    final,
    c.sub.catalog_version,
    by.kind === 'platform',
    prior,
  );
  const [sched, scheduled] = await Promise.all([
    scheduledSubscription(ctx.env.DB, orgId),
    scheduledPurchases(ctx.env.DB, orgId),
  ]);
  const statement = {
    lines: final.lines,
    totalMinor: final.total,
    period: c.period.month,
  };
  try {
    await writeClose(ctx, {
      orgId,
      by,
      activeId: c.sub.id,
      scheduledSubId: sched?.id ?? null,
      activePurchaseIds: c.held.map((h) => h.id),
      scheduledPurchaseIds: scheduled.map((p) => p.id),
      accountRevision: c.account.revision,
      now: c.now,
      statement: finalRow,
      period:
        period?.status === 'open' ? { startMs: period.start_ms, revision: period.revision } : null,
      audit: {
        ...auditActor(actor),
        orgId,
        action: 'org.billing_close',
        targetType: 'org',
        targetId: orgId,
        detail: {
          plan: c.sub.plan_id,
          period: statement.period,
          totalMinor: statement.totalMinor,
          ended: c.held.map((h) => h.addon_id),
          lines: statement.lines.map((l) => ({ kind: l.kind, amountMinor: l.amountMinor })),
        },
      },
    });
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'BILLING_CHANGED')
      throw new ConflictError('The plan changed. Reload and retry.', 'BILLING_CHANGED');
    throw error;
  }
  ctx.waitUntil(ctx.env.JOBS.send({ kind: 'billing.outbox', orgId }));
  ctx.log.info('billing.close', { orgId, totalMinor: statement.totalMinor });
  return { closedAt: c.now, finalStatement: statement };
}
