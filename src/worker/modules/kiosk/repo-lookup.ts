import { all, stmt } from '../../platform/db.ts';
import type { KioskKeyKind } from './lookup-keys.ts';

/** More candidates than a screen shows: more than one pass per typed value is the only ambiguity we resolve. */
export const CANDIDATE_LIMIT = 9;

export interface KioskPassRow {
  id: string;
  mode: 'live' | 'test';
  serial: string;
  personalization: Record<string, unknown> | null;
  holderEmail: string | null;
  status: string;
  removedAt: number | null;
  templateId: string;
  templateVersion: string;
  rowVersion: number;
}

interface RawPass {
  id: string;
  mode: 'live' | 'test';
  serial: string;
  personalization: string | null;
  holder_email: string | null;
  status: string;
  removed_at: number | null;
  template_id: string;
  template_version: string;
  row_version: number;
}

function objectOf(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    // A pass whose personalization is not JSON has no name to find it by.
    return null;
  }
}

const rowOf = (r: RawPass): KioskPassRow => ({
  id: r.id,
  mode: r.mode,
  serial: r.serial,
  personalization: objectOf(r.personalization),
  holderEmail: r.holder_email,
  status: r.status,
  removedAt: r.removed_at,
  templateId: r.template_id,
  templateVersion: r.template_version,
  rowVersion: r.row_version,
});

/**
 * The pass's keys, replaced in one batch with the write that changed it. With `rowVersion` the batch
 * writes only while the pass still has that version, so keys made from an older read never land.
 */
export function replaceKeyStmts(
  db: D1Database,
  pass: { id: string; orgId: string; mode: 'live' | 'test' },
  keys: readonly { kind: KioskKeyKind; key: string }[],
  rowVersion?: number,
): D1PreparedStatement[] {
  const fenced = rowVersion !== undefined;
  const fence = fenced ? ' AND EXISTS (SELECT 1 FROM passes WHERE id = ? AND row_version = ?)' : '';
  const fenceParams = fenced ? [pass.id, rowVersion] : [];
  return [
    stmt(db, `DELETE FROM scan_kiosk_lookup_keys WHERE pass_id = ?${fence}`, [
      pass.id,
      ...fenceParams,
    ]),
    ...keys.map((k) =>
      stmt(
        db,
        `INSERT OR IGNORE INTO scan_kiosk_lookup_keys (org_id, mode, kind, key, pass_id)
         SELECT ?, ?, ?, ?, ? WHERE 1 = 1${fence}`,
        [pass.orgId, pass.mode, k.kind, k.key, pass.id, ...fenceParams],
      ),
    ),
  ];
}

export async function keyedPassIds(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  kind: KioskKeyKind,
  key: string,
): Promise<string[]> {
  const rows = await all<{ pass_id: string }>(
    db,
    `SELECT k.pass_id FROM scan_kiosk_lookup_keys k
     JOIN passes p ON p.id = k.pass_id AND p.status = 'active'
       AND p.removed_at IS NULL AND p.deleted_at IS NULL
     WHERE k.org_id = ? AND k.mode = ? AND k.kind = ? AND k.key = ?
     ORDER BY k.pass_id DESC LIMIT ${CANDIDATE_LIMIT}`,
    [orgId, mode, kind, key],
  );
  return rows.map((r) => r.pass_id);
}

/** Member numbers: the pass's own `lookup_hash`, indexed on (org_id, lookup_hash). */
export async function memberPassIds(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  lookupHash: string,
): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM passes
     WHERE org_id = ? AND lookup_hash = ? AND mode = ? AND status = 'active'
       AND removed_at IS NULL AND deleted_at IS NULL ORDER BY id LIMIT ${CANDIDATE_LIMIT}`,
    [orgId, lookupHash, mode],
  );
  return rows.map((r) => r.id);
}

const PASS_COLUMNS =
  'p.id, p.mode, p.serial, p.personalization, p.holder_email, p.status, p.removed_at, p.template_id, p.template_version, p.row_version';

export async function passRowsByIds(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  ids: readonly string[],
): Promise<KioskPassRow[]> {
  if (ids.length === 0) return [];
  const rows = await all<RawPass>(
    db,
    `SELECT ${PASS_COLUMNS} FROM passes p
     WHERE p.org_id = ? AND p.mode = ? AND p.deleted_at IS NULL
       AND p.id IN (SELECT value FROM json_each(?)) ORDER BY p.id`,
    [orgId, mode, JSON.stringify(ids)],
  );
  return rows.map(rowOf);
}

/** The pass a scan was written for: a replay carries no card, so the stored row names it. */
export async function passRowOfScan(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  scanId: string,
): Promise<KioskPassRow | null> {
  const rows = await all<RawPass>(
    db,
    `SELECT ${PASS_COLUMNS} FROM scans s JOIN passes p ON p.id = s.pass_id
     WHERE s.id = ? AND s.org_id = ? AND s.mode = ? AND p.org_id = ? AND p.deleted_at IS NULL`,
    [scanId, orgId, mode, orgId],
  );
  const row = rows[0];
  return row ? rowOf(row) : null;
}

/** One page of an org's passes after `after`, for the backfill. */
export async function passPageAfter(
  db: D1Database,
  orgId: string,
  after: string,
  limit: number,
): Promise<KioskPassRow[]> {
  const rows = await all<RawPass>(
    db,
    `SELECT ${PASS_COLUMNS} FROM passes p
     WHERE p.org_id = ? AND p.id > ? AND p.deleted_at IS NULL ORDER BY p.id LIMIT ?`,
    [orgId, after, limit],
  );
  return rows.map(rowOf);
}

/** One pass of the org, in either mode, for a single-pass reindex. */
export async function passRowById(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<KioskPassRow[]> {
  const rows = await all<RawPass>(
    db,
    `SELECT ${PASS_COLUMNS} FROM passes p WHERE p.org_id = ? AND p.id = ? AND p.deleted_at IS NULL`,
    [orgId, id],
  );
  return rows.map(rowOf);
}

/** The pass's current `row_version`, read in the same batch as the guarded key write; no row when it is deleted. */
export const passVersionStmt = (db: D1Database, orgId: string, id: string) =>
  stmt(db, 'SELECT row_version FROM passes WHERE id = ? AND org_id = ? AND deleted_at IS NULL', [
    id,
    orgId,
  ]);

/** Passes among `ids` that carry a guardian acceptance: a walk-in with a minor. Find me never lists them (K-D12, spec §2). */
export async function guardianPassIds(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await all<{ pass_id: string }>(
    db,
    `SELECT DISTINCT pass_id FROM scan_agreement_acceptances
      WHERE org_id = ? AND mode = ? AND signer_role = 'guardian'
        AND pass_id IN (SELECT value FROM json_each(?))`,
    [orgId, mode, JSON.stringify(ids)],
  );
  return new Set(rows.map((r) => r.pass_id));
}
