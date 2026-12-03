import type { CustomerSync } from '../../billing/provider.ts';
import { all, first } from '../../platform/db.ts';

/** The org's current billing identity for a customer sync; no PII beyond the org name is held here. */
export async function loadCustomerSync(
  db: D1Database,
  orgId: string,
  remoteCustomerId: string | null,
): Promise<CustomerSync | null> {
  const row = await first<{ name: string; revision: number }>(
    db,
    `SELECT o.name AS name, a.revision AS revision FROM billing_accounts a JOIN orgs o ON o.id = a.org_id
     WHERE a.org_id = ?`,
    [orgId],
  );
  if (!row) return null;
  return {
    orgId,
    revision: row.revision,
    currency: 'usd',
    name: row.name,
    email: null,
    country: null,
    taxId: null,
    remoteCustomerId,
  };
}

/** Orgs with a row that is due (pending, or leased and not renewed): one query for the minute sweep. */
export async function dueOrgs(db: D1Database, now: number, limit: number): Promise<string[]> {
  const rows = await all<{ org_id: string }>(
    db,
    `SELECT DISTINCT org_id FROM billing_outbox
     WHERE state IN ('pending','leased') AND next_at <= ? LIMIT ?`,
    [now, limit],
  );
  return rows.map((r) => r.org_id);
}
