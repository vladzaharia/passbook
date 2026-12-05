import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import {
  BILLING_ADDON_PURPOSE,
  BILLING_EVENT_PASS_PURPOSE,
  BILLING_EVENT_PASS_START_PURPOSE,
} from '../../platform/authority-restricted/billing-purchases.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { insertStatement } from './repo-statement-write.ts';
import type { PreparedOneOff } from './service-one-off.ts';

export interface PurchaseRowFull {
  id: string;
  catalog_version: number;
  addon_id: string;
  quantity: number;
  status: 'active' | 'scheduled' | 'ended' | 'refunded';
  renews: number;
  starts_at: number;
  ends_at: number | null;
  required_by: string | null;
  accepted_total_minor: number | null;
  idempotency_key: string;
}

const COLUMNS =
  'id, catalog_version, addon_id, quantity, status, renews, starts_at, ends_at, required_by, accepted_total_minor, idempotency_key';

/** What the org holds or has coming, ended and refunded rows left out. */
export const standingPurchaseRows = (db: D1Database, orgId: string) =>
  all<PurchaseRowFull>(
    db,
    `SELECT ${COLUMNS} FROM billing_purchases WHERE org_id = ? AND status IN ('active', 'scheduled') ORDER BY starts_at, id`,
    [orgId],
  );

/** The rows a call with this key made: the purchase and the add-ons it required. */
export const purchaseRowsByKey = (db: D1Database, orgId: string, key: string) =>
  all<PurchaseRowFull>(
    db,
    `SELECT ${COLUMNS} FROM billing_purchases WHERE org_id = ? AND (idempotency_key = ? OR idempotency_key LIKE ? ESCAPE '\\') ORDER BY starts_at, required_by IS NOT NULL, id`,
    [orgId, key, `${key.replace(/[\\%_]/g, '\\$&')}:%`],
  );

export interface NewPurchase {
  id: string;
  catalogVersion: number;
  addonId: string;
  quantity: number;
  startsAt: number;
  requiredBy: string | null;
  acceptedTotalMinor: number;
  idempotencyKey: string;
  createdBy: string | null;
  /** The line of the one-off statement that bills it. */
  statementLineId: string | null;
}

/** `org.billing.purchase`: the purchase, the add-ons it required and their one-off statement land, with the audit row, in one batch. */
export async function insertPurchases(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  rows: readonly NewPurchase[],
  audit: AuditEntry,
  oneOff: PreparedOneOff | null,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_ADDON_PURPOSE,
    principal: tenantPrincipal(authority),
    checks: capabilityChecks(authority),
    target: authority.orgId,
    codes: { lineage: 'BILLING_CHANGED' },
  });
  for (const r of rows)
    g.insertSelect(
      'billing_purchases',
      [
        'id',
        'catalog_version',
        'addon_id',
        'quantity',
        'starts_at',
        'status',
        'renews',
        'created_by',
        'idempotency_key',
        'accepted_total_minor',
        'required_by',
        'statement_line_id',
      ],
      [
        r.id,
        r.catalogVersion,
        r.addonId,
        r.quantity,
        r.startsAt,
        'active',
        1,
        r.createdBy,
        r.idempotencyKey,
        r.acceptedTotalMinor,
        r.requiredBy,
        r.statementLineId,
      ],
    );
  if (oneOff) insertStatement(g, oneOff.statement, oneOff.newId);
  g.add(grantedAudit(g, ctx, audit));
  await g.commit();
}

/** `org.billing.purchase`: the listed purchases end at the period's close; they stay active until then. */
export async function endPurchases(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  ids: readonly string[],
  endsAt: number,
  accountRevision: number,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_ADDON_PURPOSE,
    principal: tenantPrincipal(authority),
    checks: capabilityChecks(authority),
    target: authority.orgId,
    codes: { lineage: 'BILLING_CHANGED' },
  });
  for (const id of ids)
    g.update('billing_purchases', {
      set: { ends_at: endsAt },
      where: { id, status: 'active', ends_at: null },
    });
  // A removal or a plan change that read the same revision loses: the limit check ran on that read.
  g.update('billing_accounts', {
    set: { updated_at: ctx.clock.now() },
    inc: ['revision'],
    where: { revision: accountRevision },
    require: 'one',
  });
  g.add(grantedAudit(g, ctx, audit));
  await g.commit();
}

export interface EventPassRow {
  id: string;
  size: string;
  status: 'pending' | 'active' | 'ended';
  on_sale_from: number;
  starts_at: number | null;
  ends_at: number;
  fee_minor: number;
  accepted_total_minor: number;
  catalog_version: number;
  idempotency_key: string;
}

const EP_COLUMNS =
  'id, size, status, on_sale_from, starts_at, ends_at, fee_minor, accepted_total_minor, catalog_version, idempotency_key';

export const eventPassRow = (db: D1Database, orgId: string, id: string) =>
  first<EventPassRow>(db, `SELECT ${EP_COLUMNS} FROM event_passes WHERE org_id = ? AND id = ?`, [
    orgId,
    id,
  ]);

export const eventPassByKey = (db: D1Database, orgId: string, key: string) =>
  first<EventPassRow>(
    db,
    `SELECT ${EP_COLUMNS} FROM event_passes WHERE org_id = ? AND idempotency_key = ?`,
    [orgId, key],
  );

export const eventPassBindings = (db: D1Database, id: string) =>
  all<{ kind: 'template' | 'door_day'; ref: string }>(
    db,
    'SELECT kind, ref FROM event_pass_bindings WHERE event_pass_id = ? ORDER BY kind, ref',
    [id],
  );

/** Templates of the org among `ids`, so a pass is bound only to its own templates. */
export const orgTemplateIds = (db: D1Database, orgId: string, ids: readonly string[]) =>
  all<{ id: string }>(
    db,
    `SELECT id FROM templates WHERE org_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
    [orgId, ...ids],
  );

export interface NewEventPass {
  id: string;
  catalogVersion: number;
  size: string;
  onSaleFrom: number;
  endsAt: number;
  feeMinor: number;
  acceptedTotalMinor: number;
  createdBy: string | null;
  createdAt: number;
  idempotencyKey: string;
  templateIds: readonly string[];
  doorDays: readonly string[];
}

/** `org.billing.event_pass`: the pass, its bindings, its one-off statement and the audit row land in one batch. */
export async function insertEventPass(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  p: NewEventPass,
  audit: AuditEntry,
  oneOff: PreparedOneOff | null,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_EVENT_PASS_PURPOSE,
    principal: tenantPrincipal(authority),
    checks: capabilityChecks(authority),
    target: authority.orgId,
  });
  g.insertSelect(
    'event_passes',
    [
      'id',
      'catalog_version',
      'size',
      'status',
      'on_sale_from',
      'ends_at',
      'fee_minor',
      'accepted_total_minor',
      'created_by',
      'created_at',
      'idempotency_key',
    ],
    [
      p.id,
      p.catalogVersion,
      p.size,
      'pending',
      p.onSaleFrom,
      p.endsAt,
      p.feeMinor,
      p.acceptedTotalMinor,
      p.createdBy,
      p.createdAt,
      p.idempotencyKey,
    ],
  );
  for (const ref of p.templateIds)
    g.insertSelect(
      'event_pass_bindings',
      ['event_pass_id', 'kind', 'ref'],
      [p.id, 'template', ref],
    );
  for (const ref of p.doorDays)
    g.insertSelect(
      'event_pass_bindings',
      ['event_pass_id', 'kind', 'ref'],
      [p.id, 'door_day', ref],
    );
  if (oneOff) insertStatement(g, oneOff.statement, oneOff.newId);
  g.add(grantedAudit(g, ctx, audit));
  await g.commit();
}

/** `platform.billing.event_pass_start`: a pending pass starts on terms, once. */
export async function startEventPass(
  ctx: ServiceContext,
  admin: PlatformCaller,
  orgId: string,
  id: string,
  now: number,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_EVENT_PASS_START_PURPOSE,
    principal: callerPrincipal(admin),
    target: orgId,
    codes: { lineage: 'EVENT_PASS_CHANGED' },
  });
  g.update('event_passes', {
    set: { status: 'active', starts_at: now },
    where: { id, status: 'pending' },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** The end of the subscription's hold, when it has one. */
export const holdUntilOf = async (db: D1Database, subscriptionId: string) =>
  (
    await first<{ hold_until: number | null }>(
      db,
      'SELECT hold_until FROM billing_subscriptions WHERE id = ?',
      [subscriptionId],
    )
  )?.hold_until ?? null;
