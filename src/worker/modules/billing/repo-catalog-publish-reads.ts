import { all, first } from '../../platform/db.ts';

/** Plans of the version that have a preset to move: the job's work list. */
export async function presetIds(db: D1Database, version: number): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT p.id FROM catalog_plans p JOIN entitlement_preset_meta m ON m.preset = p.id WHERE p.version = ?`,
    [version],
  );
  return rows.map((r) => r.id);
}

export const planValueRows = (db: D1Database, version: number, plan: string) =>
  all<{ key: string; value: string }>(
    db,
    'SELECT key, value FROM catalog_plan_values WHERE version = ? AND plan = ?',
    [version, plan],
  );

export const activeSubscription = (db: D1Database, orgId: string) =>
  first<{ interval: string; starts_at: number; term_ends_at: number | null }>(
    db,
    "SELECT interval, starts_at, term_ends_at FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
    [orgId],
  );
