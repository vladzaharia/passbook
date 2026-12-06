import { all, first } from '../../platform/db.ts';
import type { PurchaseRow, SubscriptionRow } from './repo-accounts.ts';

export interface ChangeSubscription extends SubscriptionRow {
  hold_until: number | null;
  term_ends_at: number | null;
  previous_id: string | null;
}

const COLUMNS =
  'id, catalog_version, plan_id, interval, status, starts_at, ends_at, change_kind, hold_until, term_ends_at, previous_id';

export const activeChangeSubscription = (db: D1Database, orgId: string) =>
  first<ChangeSubscription>(
    db,
    `SELECT ${COLUMNS} FROM billing_subscriptions WHERE org_id = ? AND status = 'active'`,
    [orgId],
  );

export const subscriptionById = (db: D1Database, orgId: string, id: string) =>
  first<ChangeSubscription>(
    db,
    `SELECT ${COLUMNS} FROM billing_subscriptions WHERE org_id = ? AND id = ?`,
    [orgId, id],
  );

export const scheduledSubscription = (db: D1Database, orgId: string) =>
  first<ChangeSubscription>(
    db,
    `SELECT ${COLUMNS} FROM billing_subscriptions WHERE org_id = ? AND status = 'scheduled'`,
    [orgId],
  );

/** The scheduled purchases that start with a scheduled change. */
export const scheduledPurchases = (db: D1Database, orgId: string) =>
  all<PurchaseRow>(
    db,
    `SELECT id, addon_id, quantity, status, renews, starts_at, ends_at FROM billing_purchases
     WHERE org_id = ? AND status = 'scheduled' ORDER BY id`,
    [orgId],
  );

/** Purchases an upgrade ended at `at`: an undo brings them back. */
export const purchasesEndedAt = (db: D1Database, orgId: string, at: number) =>
  all<PurchaseRow>(
    db,
    `SELECT id, addon_id, quantity, status, renews, starts_at, ends_at FROM billing_purchases
     WHERE org_id = ? AND status = 'ended' AND ends_at = ? ORDER BY id`,
    [orgId, at],
  );

/** The rated meters of a local month: live passes is the busiest day, the others add up. */
export async function ratedUsage(
  db: D1Database,
  orgId: string,
  month: string,
): Promise<{ live_passes: number; passes_issued: number; emails: number }> {
  const rows = await all<{ meter: string; total: number; peak: number }>(
    db,
    `SELECT d.meter, COALESCE(SUM(d.quantity), 0) AS total, COALESCE(MAX(d.quantity), 0) AS peak
     FROM usage_daily d WHERE d.org_id = ? AND d.local_day >= ? AND d.local_day < ?
       AND d.meter IN ('live_passes', 'passes_issued', 'emails') GROUP BY d.meter`,
    [orgId, `${month}-01`, `${month}-32`],
  );
  const by = new Map(rows.map((r) => [r.meter, r]));
  return {
    live_passes: by.get('live_passes')?.peak ?? 0,
    passes_issued: by.get('passes_issued')?.total ?? 0,
    emails: by.get('emails')?.total ?? 0,
  };
}

/** What counts against a limit, by entitlement key: table and the label column. */
const OBJECTS: Record<string, { sql: string }> = {
  'scanning.devices': {
    sql: 'SELECT id, name FROM scanners WHERE org_id = ? AND revoked_at IS NULL ORDER BY name, id LIMIT ?',
  },
  'scanning.staff': {
    sql: 'SELECT id, name FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL AND practice = 0 ORDER BY name, id LIMIT ?',
  },
  'scanning.zones': {
    sql: 'SELECT id, name FROM scan_zones WHERE org_id = ? AND archived_at IS NULL ORDER BY name, id LIMIT ?',
  },
  templates: {
    sql: "SELECT id, name FROM templates WHERE org_id = ? AND status <> 'deleted' ORDER BY name, id LIMIT ?",
  },
  connections: {
    sql: 'SELECT id, name FROM connections WHERE org_id = ? ORDER BY name, id LIMIT ?',
  },
  'webhooks.endpoints': {
    sql: 'SELECT id, url AS name FROM webhook_endpoints WHERE org_id = ? ORDER BY url, id LIMIT ?',
  },
  'nfc.tags': {
    sql: "SELECT id, COALESCE(label, id) AS name FROM nfc_tags WHERE org_id = ? AND status = 'active' ORDER BY id LIMIT ?",
  },
};

/** The objects over a limit, in a stable order: the ones to archive or remove. Keys without a list return none. */
export async function objectsOf(
  db: D1Database,
  orgId: string,
  key: string,
  limit: number,
): Promise<{ id: string; name: string }[]> {
  const q = OBJECTS[key];
  return q ? all<{ id: string; name: string }>(db, q.sql, [orgId, limit]) : [];
}
