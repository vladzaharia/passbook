import { all, chunk, first, placeholders } from '../../platform/db.ts';

/** The passes among `passIds` that carry a rolling seed: one batched read per 90 ids. */
export async function rollingPassIds(
  db: D1Database,
  passIds: readonly string[],
): Promise<Set<string>> {
  const rolling = new Set<string>();
  for (const ids of chunk([...new Set(passIds)])) {
    const rows = await all<{ pass_id: string }>(
      db,
      `SELECT pass_id FROM pass_rolling WHERE pass_id IN (${placeholders(ids.length)})`,
      ids,
    );
    for (const row of rows) rolling.add(row.pass_id);
  }
  return rolling;
}

/** The seed's mode, handle and key version: what a reseed compares and sets against. */
export function rollingSeedHead(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<{ mode: string; handle_ref: string; key_version: number } | null> {
  return first(
    db,
    'SELECT mode, handle_ref, key_version FROM pass_rolling WHERE pass_id = ? AND org_id = ?',
    [passId, orgId],
  );
}

/** The org's stored `passes.rolling` value, read uncached. */
export async function rollingEntitlementValue(
  db: D1Database,
  orgId: string,
): Promise<string | null> {
  const row = await first<{ value: string }>(
    db,
    "SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = 'passes.rolling'",
    [orgId],
  );
  return row?.value ?? null;
}
