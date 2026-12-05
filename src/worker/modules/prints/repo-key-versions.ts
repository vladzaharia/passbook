import { all } from '../../platform/db.ts';

/** Active prints whose key version is not in `live`: they no longer verify and wait for a reprint. */
export async function countRetiredActivePrints(
  db: D1Database,
  live: readonly number[],
): Promise<number> {
  const rows = await all<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM pass_prints
     WHERE status = 'active' AND code_key_version NOT IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(live)],
  );
  return rows[0]?.n ?? 0;
}

/** Active prints per key version, for the operator deciding when a version can be retired. */
export async function activePrintsByKeyVersion(db: D1Database): Promise<Map<number, number>> {
  const rows = await all<{ v: number; n: number }>(
    db,
    `SELECT code_key_version AS v, COUNT(*) AS n FROM pass_prints WHERE status = 'active' GROUP BY code_key_version`,
  );
  return new Map(rows.map((r) => [r.v, r.n]));
}
