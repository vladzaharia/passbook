import { jobGrant } from '../../platform/authority.ts';
import { isNotNull } from '../../platform/authority-expr.ts';
import { BILLING_MONEY_RETENTION_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * The money tables in the order their rows can go: what points at a statement first, then the statements, then
 * the credits. S2b adds its tables (credit applications, payments, manual invoices) where they belong, with the
 * grant layer's closed-org allowlist; a table that is not in both is not deleted.
 */
const MONEY_TABLES = ['billing_statement_lines', 'billing_statements', 'billing_credits'] as const;

export interface MoneyOrg {
  id: string;
  purged_at: number;
}

/** Purged orgs old enough to be checked, not held, that still keep a money row. One query, oldest first. */
export const moneyOrgsDue = (db: D1Database, purgedBefore: number, limit: number) =>
  all<MoneyOrg>(
    db,
    `SELECT o.id, o.purged_at FROM orgs o
     WHERE o.status = 'deleted' AND o.purged_at IS NOT NULL AND o.purged_at <= ?
       AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL)
       AND (EXISTS (SELECT 1 FROM billing_statements s WHERE s.org_id = o.id)
         OR EXISTS (SELECT 1 FROM billing_credits c WHERE c.org_id = o.id))
     ORDER BY o.purged_at, o.id LIMIT ?`,
    [purgedBefore, limit],
  );

export interface MoneyFacts {
  purged_at: number | null;
  /** The zone of the org's last statement; null when it has none. */
  time_zone: string | null;
}

export const moneyFacts = (db: D1Database, orgId: string) =>
  first<MoneyFacts>(
    db,
    `SELECT o.purged_at,
       (SELECT s.time_zone FROM billing_statements s WHERE s.org_id = o.id
         ORDER BY s.period_end_ms DESC, s.created_at DESC LIMIT 1) AS time_zone
     FROM orgs o WHERE o.id = ? AND o.status = 'deleted'`,
    [orgId],
  );

/** Deletes every money row of the org in one batch. A live org, or one held, is refused by the grant. */
export async function deleteMoneyRows(ctx: ServiceContext, orgId: string): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: BILLING_MONEY_RETENTION_PURPOSE,
    job: 'billing-money-retention',
    orgId,
    closedOk: true,
    tables: [...MONEY_TABLES],
  });
  for (const table of MONEY_TABLES) g.delete(table, { where: { id: isNotNull() } });
  await g.commit();
}
