import { all, batch, chunk, type SqlValue, stmt } from '../../platform/db.ts';
import type { ErasePhase } from './repo-erase.ts';

/** Needles one statement tries: D1 binds at most 100 values and each needle repeats the match. */
export const NEEDLES = 30;
const SLICE = 500;
const MAX_SLICES = 20;

export interface ScrubPassRow {
  pass_ref: string;
  pass_id: string | null;
  scrub_id: string | null;
  phase: ErasePhase;
}

/** The snapshot rows whose pass is deleted and still to scrub, in ref order after `after`. */
export const deletedPasses = (db: D1Database, requestId: string, after: string, limit: number) =>
  all<ScrubPassRow>(
    db,
    `SELECT pass_ref, pass_id, scrub_id, phase FROM data_request_passes
     WHERE request_id = ? AND released_at IS NULL AND phase = 'deleted' AND pass_ref > ?
     ORDER BY pass_ref LIMIT ?`,
    [requestId, after, limit],
  );

/** Every pass id the request erased, for matching logs and captures. */
export async function erasedIds(db: D1Database, requestId: string): Promise<string[]> {
  const rows = await all<{ id: string | null }>(
    db,
    `SELECT coalesce(scrub_id, pass_id) AS id FROM data_request_passes
     WHERE request_id = ? AND released_at IS NULL AND phase IN ('deleted', 'scrubbed')`,
    [requestId],
  );
  return rows.flatMap((r) => (r.id ? [r.id] : []));
}

/** Every address of the person's account (found by the request's user or its contact address), lower-cased. */
export async function accountEmails(
  db: D1Database,
  userId: string | null,
  contact: string | null,
): Promise<string[]> {
  const rows = await all<{ email: string }>(
    db,
    `SELECT email FROM user_emails
     WHERE user_id = ? OR user_id IN (SELECT user_id FROM user_emails WHERE email = ?)`,
    [userId, contact],
  );
  return rows.map((r) => r.email.toLowerCase());
}

/** `(instr(lower(a || b), ?) > 0 OR ...)` over the columns, one placeholder per lower-case needle. */
export function containsAny(columns: string[], count: number): string {
  const hay = `lower(${columns.map((c) => `coalesce(${c}, '')`).join(' || char(10) || ')})`;
  return `(${Array.from({ length: count }, () => `instr(${hay}, ?) > 0`).join(' OR ')})`;
}

export const needleChunks = (needles: string[]): string[][] =>
  chunk([...new Set(needles.filter((n) => n !== ''))], NEEDLES);

/** Rows changed by a batch of statements. */
export async function changed(db: D1Database, stmts: D1PreparedStatement[]): Promise<number> {
  if (stmts.length === 0) return 0;
  return (await batch(db, stmts)).reduce((n, r) => n + (r.meta.changes ?? 0), 0);
}

/** The files a pass's transfer recoveries name: removed before the rows that name them. */
export async function recoveryKeys(db: D1Database, passId: string): Promise<string[]> {
  const rows = await all<{ prior_key: string; next_key: string | null }>(
    db,
    'SELECT prior_key, next_key FROM pass_transfer_asset_recoveries WHERE pass_id = ?',
    [passId],
  );
  return [...new Set(rows.flatMap((r) => [r.prior_key, ...(r.next_key ? [r.next_key] : [])]))];
}

/** Unguarded tables keyed by a pass id with no foreign key, which survive the pass delete. */
export function passStatements(
  db: D1Database,
  orgId: string,
  passId: string,
): D1PreparedStatement[] {
  const one = (sql: string, ...params: SqlValue[]) => stmt(db, sql, params);
  return [
    one(
      "UPDATE connection_ops SET external_id = NULL, fields = '{}' WHERE org_id = ? AND pass_id = ? AND (external_id IS NOT NULL OR fields <> '{}')",
      orgId,
      passId,
    ),
    one('DELETE FROM connection_conflicts WHERE org_id = ? AND pass_id = ?', orgId, passId),
    one('DELETE FROM connection_field_locks WHERE org_id = ? AND pass_id = ?', orgId, passId),
    one('DELETE FROM scan_offline_reads WHERE org_id = ? AND pass_id = ?', orgId, passId),
    one(
      'UPDATE scan_help_requests SET pass_id = NULL WHERE org_id = ? AND pass_id = ?',
      orgId,
      passId,
    ),
    one('DELETE FROM pass_guest_codes WHERE org_id = ? AND pass_id = ?', orgId, passId),
    one('DELETE FROM pass_transfer_asset_recoveries WHERE pass_id = ?', passId),
    one('DELETE FROM revisions WHERE pass_id = ?', passId),
    one('DELETE FROM pass_event_pass WHERE org_id = ? AND pass_id = ?', orgId, passId),
    one(
      `UPDATE pass_moves SET copied_input = NULL, made_input = NULL, copied_state = NULL, made_state = NULL, conflicts = NULL
       WHERE org_id = ? AND (old_pass_id = ? OR new_pass_id = ?)
         AND (copied_input IS NOT NULL OR made_input IS NOT NULL OR copied_state IS NOT NULL
           OR made_state IS NOT NULL OR conflicts IS NOT NULL)`,
      orgId,
      passId,
      passId,
    ),
  ];
}

/** Sign-in links to the person's addresses; they carry no org. */
export const deleteMagicLinks = async (db: D1Database, emails: string[]): Promise<number> =>
  changed(
    db,
    chunk(emails, 90).map((part) =>
      stmt(
        db,
        `DELETE FROM magic_links WHERE lower(email) IN (${part.map(() => '?').join(', ')})`,
        part,
      ),
    ),
  );

/** Counter keys built from an address by the keyed digest the mail budgets use. */
export const deleteCounters = async (db: D1Database, digests: string[]): Promise<number> =>
  changed(
    db,
    digests.map((d) => stmt(db, 'DELETE FROM counters WHERE instr(key, ?) > 0', [d])),
  );

const DELETE_SLICE = {
  request_log: (where: string) =>
    `DELETE FROM request_log WHERE id IN (SELECT id FROM request_log WHERE org_id = ? AND ${where} LIMIT ${SLICE})`,
  idempotent_requests: (where: string) =>
    `DELETE FROM idempotent_requests WHERE (org_id, mode, principal, operation, key) IN (SELECT org_id, mode, principal, operation, key FROM idempotent_requests WHERE org_id = ? AND ${where} LIMIT ${SLICE})`,
} as const;

/** Rows of the org that hold a needle, deleted in slices so a big log does not stall the job. */
export async function deleteMatching(
  db: D1Database,
  table: keyof typeof DELETE_SLICE,
  orgId: string,
  columns: string[],
  needles: string[],
): Promise<number> {
  let total = 0;
  for (const part of needleChunks(needles)) {
    const where = containsAny(columns, part.length);
    for (let i = 0; i < MAX_SLICES; i++) {
      const { meta } = await stmt(db, DELETE_SLICE[table](where), [orgId, ...part]).run();
      total += meta.changes ?? 0;
      if ((meta.changes ?? 0) < SLICE) break;
    }
  }
  return total;
}
