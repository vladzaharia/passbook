import type { BillingCreditDto } from '../../../shared/contracts/billing-credits.ts';
import type { Actor } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { BILLING_CREDIT_REVOKE_PURPOSE } from '../../platform/authority-restricted/billing-collection.ts';
import { BILLING_CREDIT_PURPOSE } from '../../platform/authority-restricted/billing-provider.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';

interface CreditRow {
  id: string;
  org_id: string;
  amount_minor: number;
  remaining_minor: number;
  currency: 'usd';
  reason: BillingCreditDto['reason'];
  note: string;
  expires_at: number | null;
  created_at: number;
  created_by_kind: 'user' | 'api_key';
  created_by: string;
  revoked_at: number | null;
}

const COLUMNS =
  'id, org_id, amount_minor, remaining_minor, currency, reason, note, expires_at, created_at, created_by_kind, created_by, revoked_at';

export const creditDto = (r: CreditRow): BillingCreditDto => ({
  id: r.id,
  orgId: r.org_id,
  amountMinor: r.amount_minor,
  remainingMinor: r.remaining_minor,
  currency: r.currency,
  reason: r.reason,
  note: r.note,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  createdBy: { kind: r.created_by_kind, id: r.created_by },
  revokedAt: r.revoked_at,
});

/** The org's account state for a credit: whether it exists, is closed or purged, and its currency. */
export const creditAccount = (db: D1Database, orgId: string) =>
  first<{ currency: string; closed_at: number | null; purged_at: number | null }>(
    db,
    `SELECT a.currency, o.closed_at, o.purged_at FROM billing_accounts a
     JOIN orgs o ON o.id = a.org_id WHERE a.org_id = ?`,
    [orgId],
  );

/** One page after `after` (a `createdAt_id` cursor), newest first; asks for one row more than `limit`. */
export const listCredits = async (
  db: D1Database,
  orgId: string,
  limit: number,
  after: { createdAt: number; id: string } | null,
) =>
  (
    await all<CreditRow>(
      db,
      `SELECT ${COLUMNS} FROM billing_credits WHERE org_id = ?${
        after ? ' AND (created_at < ? OR (created_at = ? AND id < ?))' : ''
      } ORDER BY created_at DESC, id DESC LIMIT ?`,
      after ? [orgId, after.createdAt, after.createdAt, after.id, limit + 1] : [orgId, limit + 1],
    )
  ).map(creditDto);

export interface NewCredit {
  id: string;
  orgId: string;
  amountMinor: number;
  currency: 'usd';
  reason: BillingCreditDto['reason'];
  note: string;
  expiresAt: number | null;
  idempotencyKey: string;
  now: number;
}

/** `platform.billing.credit`: the credit and its audit row land in one batch. */
export async function insertCredit(
  ctx: ServiceContext,
  admin: Actor,
  c: NewCredit,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_CREDIT_PURPOSE,
    principal: admin.principal,
    target: c.orgId,
  });
  g.insertSelect(
    'billing_credits',
    [
      'id',
      'org_id',
      'currency',
      'amount_minor',
      'remaining_minor',
      'reason',
      'note',
      'expires_at',
      'idempotency_key',
      'created_by_kind',
      'created_by',
      'created_at',
      'updated_at',
    ],
    [
      c.id,
      c.orgId,
      c.currency,
      c.amountMinor,
      c.amountMinor,
      c.reason,
      c.note,
      c.expiresAt,
      c.idempotencyKey,
      admin.actorType,
      admin.actorId,
      c.now,
      c.now,
    ],
  );
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** The credit's balance and whether it is revoked; null when the org has no such credit. */
export const creditState = (db: D1Database, orgId: string, id: string) =>
  first<{ remaining_minor: number; revoked_at: number | null }>(
    db,
    'SELECT remaining_minor, revoked_at FROM billing_credits WHERE org_id = ? AND id = ?',
    [orgId, id],
  );

/**
 * `platform.billing.credit_revoke`: the balance goes to zero, then the credit is marked revoked (the table does not
 * allow both in one write), with its audit row. A balance that moved since `remaining` was read aborts the batch.
 */
export async function revokeCreditRow(
  ctx: ServiceContext,
  admin: Actor,
  r: { orgId: string; id: string; remaining: number; now: number },
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_CREDIT_REVOKE_PURPOSE,
    principal: admin.principal,
    target: r.orgId,
    codes: { lineage: 'CREDIT_CONFLICT' },
  });
  g.update('billing_credits', {
    set: { remaining_minor: 0, updated_at: r.now },
    where: { org_id: r.orgId, id: r.id, remaining_minor: r.remaining, revoked_at: null },
    require: 'one',
  });
  g.update('billing_credits', {
    set: { revoked_at: r.now, revoked_by: admin.actorId, updated_at: r.now },
    where: { org_id: r.orgId, id: r.id, remaining_minor: 0, revoked_at: null },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}
