import { grant } from '../../platform/authority.ts';
import { AuthorityError } from '../../platform/authority-error.ts';
import {
  BILLING_CLOSE_PLATFORM_PURPOSE,
  BILLING_CLOSE_PURPOSE,
  BILLING_PLAN_CHANGE_PURPOSE,
} from '../../platform/authority-restricted/billing-accounts.ts';
import type { SqlValue } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { enqueueCustomerClose } from './repo-outbox.ts';

/** Who writes: the org's own billing manager, or a platform admin through the org close. */
export type BillingBy =
  | { kind: 'org'; authority: TenantPassWrite }
  | { kind: 'platform'; userId: string; sessionId: string };

/** A tenant grant supplies `org_id` itself and refuses a statement that names it; a platform grant needs it named. */
const ow = (w: { orgId: string; by: BillingBy }) =>
  w.by.kind === 'org' ? {} : { org_id: w.orgId };
const ins = (
  w: { by: BillingBy },
  columns: string[],
  values: SqlValue[],
): [string[], SqlValue[]] =>
  w.by.kind === 'org'
    ? [columns.filter((c) => c !== 'org_id'), values.filter((_, i) => columns[i] !== 'org_id')]
    : [columns, values];

export function billingGrant(
  ctx: ServiceContext,
  orgId: string,
  by: BillingBy,
  purpose: 'change' | 'close',
) {
  if (by.kind === 'platform') {
    if (purpose !== 'close')
      throw new AuthorityError(
        'GRANT_BAD_PURPOSE',
        'A platform admin writes billing only to close it.',
      );
    return grant(ctx, {
      purpose: BILLING_CLOSE_PLATFORM_PURPOSE,
      principal: { kind: 'platform', userId: by.userId, sessionIdHash: by.sessionId },
      target: orgId,
      codes: { lineage: 'BILLING_CHANGED' },
      tables: ['billing_accounts', 'billing_subscriptions', 'billing_purchases', 'billing_outbox'],
    });
  }
  return grant(ctx, {
    purpose: purpose === 'close' ? BILLING_CLOSE_PURPOSE : BILLING_PLAN_CHANGE_PURPOSE,
    principal: tenantPrincipal(by.authority),
    target: orgId,
    checks: capabilityChecks(by.authority),
    codes: { lineage: 'BILLING_CHANGED' },
  });
}

export interface NextSubscription {
  id: string;
  catalogVersion: number;
  plan: string;
  interval: 'month' | 'year';
  status: 'active' | 'scheduled';
  kind: 'upgrade' | 'downgrade' | 'renewal';
  startsAt: number;
  holdUntil: number | null;
  termEndsAt: number | null;
}

export interface NextPurchase {
  id: string;
  addonId: string;
  quantity: number;
  key: string;
}

export interface ChangeWrite {
  orgId: string;
  by: BillingBy;
  /** The subscription read as active: another change in between aborts the batch. */
  activeId: string;
  accountRevision: number;
  next: NextSubscription;
  /** Set when the account's `billable` follows the new plan (it starts now). */
  billable: boolean | null;
  /** Purchases the new plan includes: they end now. */
  endPurchaseIds: string[];
  /** Kept add-ons that start with a scheduled change. */
  keep: NextPurchase[];
  /** A scheduled change this one replaces. */
  replace: { subId: string; purchaseIds: string[] } | null;
  createdBy: string | null;
  now: number;
  audit: AuditEntry;
}

const PURCHASE_COLUMNS = [
  'id',
  'org_id',
  'catalog_version',
  'addon_id',
  'quantity',
  'starts_at',
  'status',
  'renews',
  'created_by',
  'idempotency_key',
];

const SUB_COLUMNS = [
  'id',
  'org_id',
  'catalog_version',
  'plan_id',
  'interval',
  'status',
  'starts_at',
  'hold_until',
  'term_ends_at',
  'change_kind',
  'previous_id',
  'created_by',
];

/** The old scheduled change goes, then the new subscription lands and the account moves with it, in one batch. */
export async function writeChange(ctx: ServiceContext, w: ChangeWrite, catalogVersion: number) {
  const g = billingGrant(ctx, w.orgId, w.by, 'change');
  for (const id of w.replace?.purchaseIds ?? [])
    g.delete('billing_purchases', { where: { id, ...ow(w), status: 'scheduled' } });
  if (w.replace)
    g.delete('billing_subscriptions', {
      where: { id: w.replace.subId, ...ow(w), status: 'scheduled' },
    });
  if (w.next.status === 'active') {
    g.update('billing_subscriptions', {
      set: { status: 'ended', ends_at: w.now },
      where: { id: w.activeId, ...ow(w), status: 'active' },
      require: 'one',
    });
    for (const id of w.endPurchaseIds)
      g.update('billing_purchases', {
        set: { status: 'ended', ends_at: w.now },
        where: { id, ...ow(w), status: 'active' },
        require: 'one',
      });
  }
  g.insertSelect(
    'billing_subscriptions',
    ...ins(w, SUB_COLUMNS, [
      w.next.id,
      w.orgId,
      w.next.catalogVersion,
      w.next.plan,
      w.next.interval,
      w.next.status,
      w.next.startsAt,
      w.next.holdUntil,
      w.next.termEndsAt,
      w.next.kind,
      w.activeId,
      w.createdBy,
    ]),
  );
  for (const k of w.keep) {
    const row = ins(w, PURCHASE_COLUMNS, [
      k.id,
      w.orgId,
      catalogVersion,
      k.addonId,
      k.quantity,
      w.next.startsAt,
      'scheduled',
      1,
      w.createdBy,
      k.key,
    ]);
    g.insertSelect('billing_purchases', ...row);
  }
  g.update('billing_accounts', {
    set: { ...(w.billable === null ? {} : { billable: w.billable ? 1 : 0 }), updated_at: w.now },
    inc: ['revision'],
    where: { ...ow(w), revision: w.accountRevision },
    require: 'one',
  });
  grantedAudit(g, ctx, w.audit);
  await g.commit();
}

export interface UndoWrite {
  orgId: string;
  by: BillingBy;
  currentId: string;
  previousId: string;
  /** Ended purchases the upgrade closed, brought back. */
  restoreIds: string[];
  accountRevision: number;
  billable: boolean;
  now: number;
  audit: AuditEntry;
}

/** The upgrade ends and the subscription before it is active again, with the add-ons it ended. */
export async function writeUndo(ctx: ServiceContext, w: UndoWrite): Promise<void> {
  const g = billingGrant(ctx, w.orgId, w.by, 'change');
  g.update('billing_subscriptions', {
    set: { status: 'ended', ends_at: w.now },
    where: { id: w.currentId, ...ow(w), status: 'active' },
    require: 'one',
  });
  g.update('billing_subscriptions', {
    set: { status: 'active', ends_at: null },
    where: { id: w.previousId, ...ow(w), status: 'ended' },
    require: 'one',
  });
  for (const id of w.restoreIds)
    g.update('billing_purchases', {
      set: { status: 'active', ends_at: null },
      where: { id, ...ow(w), status: 'ended' },
      require: 'one',
    });
  g.update('billing_accounts', {
    set: { billable: w.billable ? 1 : 0, updated_at: w.now },
    inc: ['revision'],
    where: { ...ow(w), revision: w.accountRevision },
    require: 'one',
  });
  grantedAudit(g, ctx, w.audit);
  await g.commit();
}

export interface DropWrite {
  orgId: string;
  by: BillingBy;
  subId: string;
  purchaseIds: string[];
  accountRevision: number;
  now: number;
  audit: AuditEntry;
}

/** A scheduled change and the add-ons kept with it are removed. */
export async function writeDrop(ctx: ServiceContext, w: DropWrite): Promise<void> {
  const g = billingGrant(ctx, w.orgId, w.by, 'change');
  for (const id of w.purchaseIds)
    g.delete('billing_purchases', { where: { id, ...ow(w), status: 'scheduled' } });
  g.delete('billing_subscriptions', {
    where: { id: w.subId, ...ow(w), status: 'scheduled' },
    require: 'one',
  });
  g.update('billing_accounts', {
    set: { updated_at: w.now },
    inc: ['revision'],
    where: { ...ow(w), revision: w.accountRevision },
    require: 'one',
  });
  grantedAudit(g, ctx, w.audit);
  await g.commit();
}

export interface CloseWrite {
  orgId: string;
  by: BillingBy;
  activeId: string;
  scheduledSubId: string | null;
  activePurchaseIds: string[];
  scheduledPurchaseIds: string[];
  accountRevision: number;
  /** Providers that hold this org's customer: each is told it closed, in this batch. */
  providers: string[];
  now: number;
  audit: AuditEntry;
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
  for (const provider of w.providers)
    enqueueCustomerClose(g, ctx, w, provider, w.by.kind === 'platform');
  grantedAudit(g, ctx, w.audit);
  await g.commit();
}
