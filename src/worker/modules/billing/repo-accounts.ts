import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { BILLING_PLAN_SET_PURPOSE } from '../../platform/authority-restricted/billing-accounts.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { insertStatement } from './repo-statement-write.ts';
import type { PreparedOneOff } from './service-one-off.ts';

export interface AccountRow {
  payer_org_id: string;
  billable: number;
  revision: number;
}

export interface SubscriptionRow {
  id: string;
  catalog_version: number;
  plan_id: string;
  interval: 'month' | 'year';
  status: 'active' | 'scheduled' | 'ended';
  starts_at: number;
  ends_at: number | null;
  term_ends_at: number | null;
  change_kind: 'new' | 'upgrade' | 'downgrade' | 'renewal' | 'admin' | 'auto_up';
}

export interface PurchaseRow {
  id: string;
  addon_id: string;
  quantity: number;
  status: 'active' | 'scheduled' | 'ended' | 'refunded';
  renews: number;
  starts_at: number;
  ends_at: number | null;
}

export const accountRow = (db: D1Database, orgId: string) =>
  first<AccountRow>(
    db,
    'SELECT payer_org_id, billable, revision FROM billing_accounts WHERE org_id = ?',
    [orgId],
  );

export const accountProvider = (db: D1Database, orgId: string) =>
  first<{ provider: string }>(db, 'SELECT provider FROM billing_accounts WHERE org_id = ?', [
    orgId,
  ]);

const SUBSCRIPTION_COLUMNS =
  'id, catalog_version, plan_id, interval, status, starts_at, ends_at, term_ends_at, change_kind';

export const activeSubscription = (db: D1Database, orgId: string) =>
  first<SubscriptionRow>(
    db,
    `SELECT ${SUBSCRIPTION_COLUMNS} FROM billing_subscriptions WHERE org_id = ? AND status = 'active'`,
    [orgId],
  );

/** What the org has now or has coming: ended and refunded purchases are history. */
export const standingPurchases = (db: D1Database, orgId: string) =>
  all<PurchaseRow>(
    db,
    `SELECT id, addon_id, quantity, status, renews, starts_at, ends_at FROM billing_purchases
     WHERE org_id = ? AND status IN ('active', 'scheduled') ORDER BY starts_at, id`,
    [orgId],
  );

/** A plan of a catalog version, or null when the version lacks it. */
export const catalogPlan = (db: D1Database, version: number, plan: string) =>
  first<{ billable: number; quoted: number }>(
    db,
    'SELECT billable, quoted FROM catalog_plans WHERE version = ? AND id = ?',
    [version, plan],
  );

export interface PlanWrite {
  orgId: string;
  admin: PlatformCaller;
  /** The subscription read as active: another change in between aborts the batch. */
  endId: string;
  accountRevision: number;
  next: {
    id: string;
    catalogVersion: number;
    plan: string;
    interval: 'month' | 'year';
    /** When an annual term ends; null for a monthly row (S1 R11). */
    termEndsAt: number | null;
  };
  billable: boolean;
  by: string;
  now: number;
  audit: AuditEntry;
  /** The first advance of the new plan (S1 D7), written in the same batch. */
  oneOff: PreparedOneOff | null;
}

/**
 * `platform.billing.plan_set`: the old subscription ends, the new one starts, the account follows, the first
 * advance is billed and the audit row lands in one batch, only while the subscription and account are the ones the caller read.
 */
export async function writePlan(ctx: ServiceContext, w: PlanWrite): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_PLAN_SET_PURPOSE,
    principal: callerPrincipal(w.admin),
    target: w.orgId,
    codes: { lineage: 'BILLING_CHANGED' },
  });
  g.update('billing_subscriptions', {
    set: { status: 'ended', ends_at: w.now },
    where: { id: w.endId, org_id: w.orgId, status: 'active' },
    require: 'one',
  });
  g.insertSelect(
    'billing_subscriptions',
    [
      'id',
      'org_id',
      'catalog_version',
      'plan_id',
      'interval',
      'status',
      'starts_at',
      'term_ends_at',
      'change_kind',
      'previous_id',
      'created_by',
    ],
    [
      w.next.id,
      w.orgId,
      w.next.catalogVersion,
      w.next.plan,
      w.next.interval,
      'active',
      w.now,
      w.next.termEndsAt,
      'admin',
      w.endId,
      w.by,
    ],
  );
  g.update('billing_accounts', {
    set: { billable: w.billable ? 1 : 0, updated_at: w.now },
    inc: ['revision'],
    where: { org_id: w.orgId, revision: w.accountRevision },
    require: 'one',
  });
  if (w.oneOff) insertStatement(g, w.oneOff.statement, w.oneOff.newId);
  grantedAudit(g, ctx, w.audit);
  await g.commit();
}
