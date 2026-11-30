// `retention_epochs`: the days a key keeps its rows from a moment on. A row keeps the retention of the epoch
// it was created in, so a lower plan never deletes older history (billing E6; audit retention reuses it).
import { all, stmt } from '../../platform/db.ts';

export interface Epoch {
  days: number;
  fromMs: number;
}

export interface EpochWindow {
  /** Rows created at or after this. */
  from: number;
  /** Rows created before this; null is open-ended. */
  to: number | null;
  days: number;
}

/**
 * A key's stored range: integers clamp to `floor..ceiling`. `null` (no limit) stores `ceiling`, or, with
 * `forever`, that sentinel in every org (an org's rows are then never purged).
 */
export interface EpochBounds {
  floor: number;
  ceiling: number;
  forever?: number;
}

/** An entitled value as stored days: clamped to the floor, `null` (no limit) to the ceiling or `forever`. */
export const clampEpochDays = (
  days: number | null,
  { floor, ceiling, forever }: EpochBounds,
): number =>
  days === null && forever !== undefined
    ? forever
    : Math.max(floor, Math.min(days ?? ceiling, ceiling));

/** What a row kept before epochs: the org's own setting (`ownKey`, a stored integer), else `defaultDays`. */
export interface EpochSeed {
  ownKey: string;
  defaultDays: number;
  /** The most days the setting allows; the first epoch is never cut below what rows had. Default: the key's ceiling. */
  maxDays?: number;
}

/**
 * Brings every org's epochs up to its entitled value, in one batch. An org with none gets one from the start
 * of time (with a `seed`: the days its rows had before, never less than the entitled value, so a lower plan
 * never reaches back); an org whose latest epoch differs gets a new one from `now`. A limit of `null` opens an epoch only
 * for an org that already has them: an org with no cap follows the platform plan. A value that is not a
 * number (or `null`) is ignored, so it never deletes.
 */
export function syncEpochsStmts(
  db: D1Database,
  key: string,
  bounds: EpochBounds,
  now: number,
  seed?: EpochSeed,
): D1PreparedStatement[] {
  const nullDays = bounds.forever ?? bounds.ceiling;
  const nullOpens =
    bounds.forever === undefined
      ? `CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = v.org_id AND x.key = v.key) THEN ${nullDays} END`
      : String(nullDays);
  const days = `CASE json_type(v.value)
    WHEN 'integer' THEN MAX(${bounds.floor}, MIN(CAST(v.value AS INTEGER), ${bounds.ceiling}))
    WHEN 'null' THEN ${nullOpens}
    END`;
  const latest = `(SELECT e.days FROM retention_epochs e WHERE e.org_id = v.org_id AND e.key = v.key
    ORDER BY e.from_ms DESC LIMIT 1)`;
  const own = seed ? [seed.ownKey] : [];
  const first = seed
    ? `CASE WHEN json_type(v.value) = 'null' AND ${bounds.forever ?? 'NULL'} IS NOT NULL THEN ${nullDays}
        ELSE MIN(${seed.maxDays ?? bounds.ceiling}, MAX(COALESCE((SELECT CAST(t.value AS INTEGER) FROM settings t
        WHERE t.scope = 'org:' || v.org_id AND t.key = ? AND json_type(t.value) = 'integer'), ${seed.defaultDays}),
        CASE json_type(v.value) WHEN 'integer' THEN MAX(${bounds.floor}, MIN(CAST(v.value AS INTEGER), ${bounds.ceiling}))
        WHEN 'null' THEN ${bounds.ceiling} END)) END`
    : days;
  const from = (value: string, binds: string[], sql: string, at: number) =>
    stmt(
      db,
      `INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
       SELECT v.org_id, v.key, ${value}, ? FROM org_entitlement_values v
       JOIN orgs o ON o.id = v.org_id WHERE v.key = ? AND ${days} IS NOT NULL AND ${sql}`,
      [...binds, at, key],
    );
  return [
    from(first, own, `${latest} IS NULL`, 0),
    from(days, [], `${days} IS NOT ${latest}`, now),
  ];
}

export async function syncEpochs(
  db: D1Database,
  key: string,
  bounds: EpochBounds,
  now: number,
  seed?: EpochSeed,
): Promise<void> {
  await db.batch(syncEpochsStmts(db, key, bounds, now, seed));
}

/** An org's epochs, oldest first. */
export async function readEpochs(db: D1Database, orgId: string, key: string): Promise<Epoch[]> {
  const rows = await all<{ days: number; from_ms: number }>(
    db,
    'SELECT days, from_ms FROM retention_epochs WHERE org_id = ? AND key = ? ORDER BY from_ms',
    [orgId, key],
  );
  return rows.map((r) => ({ days: r.days, fromMs: r.from_ms }));
}

/** Orgs with epochs for `key`, by id: the orgs the platform pass must leave alone. */
export async function epochOrgIds(db: D1Database, key: string): Promise<string[]> {
  const rows = await all<{ org_id: string }>(
    db,
    'SELECT DISTINCT org_id FROM retention_epochs WHERE key = ? ORDER BY org_id',
    [key],
  );
  return rows.map((r) => r.org_id);
}

/** The days a row created at `at` keeps: its epoch's, or the first epoch's for a row older than all of them. */
export function daysAt(epochs: readonly Epoch[], at: number): number | null {
  let hit = epochs[0];
  for (const e of epochs) if (e.fromMs <= at) hit = e;
  return hit?.days ?? null;
}

/** Epochs as ranges of creation time, the first reaching back to the start of time. */
export function epochWindows(epochs: readonly Epoch[]): EpochWindow[] {
  return epochs.map((e, i) => ({
    from: i === 0 ? 0 : e.fromMs,
    to: epochs[i + 1]?.fromMs ?? null,
    days: e.days,
  }));
}
