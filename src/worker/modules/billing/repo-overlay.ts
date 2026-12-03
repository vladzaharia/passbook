import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { BILLING_OVERLAY_ACCEPT_PURPOSE } from '../../platform/authority-restricted/billing-accounts.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';

export interface OverlayRow {
  id: string;
  org_id: string;
  catalog_version: number;
  base_plan: 'enterprise';
  interval: 'month' | 'year';
  price_minor: number;
  term_months: number;
  net_days: number;
  meters: string;
  included_addons: string;
  entitlement_values: string;
  contract: string;
  note: string | null;
  subscription_id: string;
  accepted_at: number;
}

const COLUMNS = `o.id, o.org_id, o.catalog_version, o.base_plan, o.interval, o.price_minor, o.term_months,
  o.net_days, o.meters, o.included_addons, o.entitlement_values, o.contract, o.note, o.subscription_id, o.accepted_at`;

/** The overlay in force: the one tied to the org's active subscription. */
export const activeOverlay = (db: D1Database, orgId: string) =>
  first<OverlayRow>(
    db,
    `SELECT ${COLUMNS} FROM catalog_overlays o
     JOIN billing_subscriptions s ON s.id = o.subscription_id AND s.status = 'active'
     WHERE o.org_id = ?`,
    [orgId],
  );

/** One overlay by id, in force or not. */
export const overlayById = (db: D1Database, id: string) =>
  first<OverlayRow>(db, `SELECT ${COLUMNS} FROM catalog_overlays o WHERE o.id = ?`, [id]);

export interface OverlayWrite {
  orgId: string;
  admin: PlatformCaller;
  /** The subscription read as active: another change in between aborts the batch. */
  endId: string;
  /** A scheduled plan change and its purchases: an accepted contract replaces them, as a drop would. */
  scheduledSubId: string | null;
  scheduledPurchaseIds: string[];
  accountRevision: number;
  subscriptionId: string;
  overlayId: string;
  catalogVersion: number;
  terms: {
    interval: 'month' | 'year';
    priceMinor: number;
    termMonths: number;
    netDays: number;
    meters: string;
    includedAddons: string;
    values: string;
    contract: string;
  };
  note: string | null;
  by: string;
  now: number;
  /** Local midnight `termMonths` on, in the org zone. */
  termEndsAt: number;
  audit: AuditEntry;
}

/**
 * `platform.billing.overlay_accept`: the old subscription ends, the enterprise one starts, its overlay is stored,
 * the account follows and the audit row lands in one batch (with `extra`'s statements, for a quote), only while the subscription and account are the ones read.
 */
export async function writeOverlay(
  ctx: ServiceContext,
  w: OverlayWrite,
  extra?: (g: Grant) => void,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_OVERLAY_ACCEPT_PURPOSE,
    principal: callerPrincipal(w.admin),
    target: w.orgId,
    codes: { lineage: 'BILLING_CHANGED' },
  });
  for (const id of w.scheduledPurchaseIds)
    g.delete('billing_purchases', { where: { id, org_id: w.orgId, status: 'scheduled' } });
  if (w.scheduledSubId)
    g.delete('billing_subscriptions', {
      where: { id: w.scheduledSubId, org_id: w.orgId, status: 'scheduled' },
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
      w.subscriptionId,
      w.orgId,
      w.catalogVersion,
      'enterprise',
      w.terms.interval,
      'active',
      w.now,
      w.termEndsAt,
      'admin',
      w.endId,
      w.by,
    ],
  );
  g.insertSelect(
    'catalog_overlays',
    [
      'id',
      'org_id',
      'catalog_version',
      'base_plan',
      'interval',
      'price_minor',
      'term_months',
      'net_days',
      'meters',
      'included_addons',
      'entitlement_values',
      'contract',
      'note',
      'subscription_id',
      'accepted_at',
      'accepted_by',
    ],
    [
      w.overlayId,
      w.orgId,
      w.catalogVersion,
      'enterprise',
      w.terms.interval,
      w.terms.priceMinor,
      w.terms.termMonths,
      w.terms.netDays,
      w.terms.meters,
      w.terms.includedAddons,
      w.terms.values,
      w.terms.contract,
      w.note,
      w.subscriptionId,
      w.now,
      w.by,
    ],
  );
  g.update('billing_accounts', {
    set: { billable: 1, updated_at: w.now },
    inc: ['revision'],
    where: { org_id: w.orgId, revision: w.accountRevision },
    require: 'one',
  });
  grantedAudit(g, ctx, w.audit);
  extra?.(g);
  await g.commit();
}
