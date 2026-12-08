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

/**
 * Every address of the account a holder-filed request belongs to, lower-cased. An org-filed request has no
 * user: it erases its own contact address and never reaches into the person's platform account.
 */
export async function accountEmails(db: D1Database, userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const rows = await all<{ email: string }>(db, 'SELECT email FROM user_emails WHERE user_id = ?', [
    userId,
  ]);
  return rows.map((r) => r.email.toLowerCase());
}

/** What ends a token in stored text: whitespace, quotes, brackets and the separators of JSON, headers and URLs. */
const BREAKS = [
  ' ',
  '"',
  "'",
  ',',
  ';',
  '&',
  '=',
  '<',
  '>',
  '/',
  '\\',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  ':',
  '?',
];
const BREAK_CHARS = ['char(9)', 'char(10)', 'char(13)'];

/**
 * `EXISTS` over the columns joined and lower-cased with every break turned into `|`, matching whole tokens only:
 * an erasure of `a@b.com` leaves `xa@b.com` and `a@b.com.au` alone. Needles come from `needleChunks`.
 */
export function containsAny(columns: string[], count: number): string {
  let hay = `lower('|' || ${columns.map((c) => `coalesce(${c}, '')`).join(" || '|' || ")} || '|')`;
  for (const b of BREAK_CHARS) hay = `replace(${hay}, ${b}, '|')`;
  for (const b of BREAKS) hay = `replace(${hay}, '${b.replaceAll("'", "''")}', '|')`;
  return `EXISTS (SELECT 1 FROM (SELECT ${hay} AS h) WHERE ${Array.from({ length: count }, () => 'instr(h, ?) > 0').join(' OR ')})`;
}

/** Needles as whole tokens (`|needle|`), in groups a statement can bind. */
export const needleChunks = (needles: string[]): string[][] =>
  chunk([...new Set(needles.filter((n) => n !== '').map((n) => `|${n}|`))], NEEDLES);

/** Rows changed by a batch of statements. */
export async function changed(db: D1Database, stmts: D1PreparedStatement[]): Promise<number> {
  if (stmts.length === 0) return 0;
  return (await batch(db, stmts)).reduce((n, r) => n + (r.meta.changes ?? 0), 0);
}

/** Tables keyed by a bare pass id carry no org: the id must belong to a pass this org's requests listed. */
const inOrgSnapshot = (column: string) =>
  `EXISTS (SELECT 1 FROM data_request_passes p JOIN data_requests r ON r.id = p.request_id
     WHERE r.org_id = ? AND coalesce(p.scrub_id, p.pass_id) = ${column})`;

/** The files a pass's transfer recoveries name: removed before the rows that name them. */
export async function recoveryKeys(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<string[]> {
  const rows = await all<{ prior_key: string; next_key: string | null }>(
    db,
    `SELECT prior_key, next_key FROM pass_transfer_asset_recoveries WHERE pass_id = ? AND ${inOrgSnapshot('pass_transfer_asset_recoveries.pass_id')}`,
    [passId, orgId],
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
      'DELETE FROM scan_help_notes WHERE org_id = ? AND request_id IN (SELECT id FROM scan_help_requests WHERE org_id = ? AND pass_id = ?)',
      orgId,
      orgId,
      passId,
    ),
    one(
      'UPDATE scan_help_requests SET pass_id = NULL WHERE org_id = ? AND pass_id = ?',
      orgId,
      passId,
    ),
    one('DELETE FROM pass_guest_codes WHERE org_id = ? AND pass_id = ?', orgId, passId),
    one('DELETE FROM pass_guest_code_seals WHERE org_id = ? AND pass_id = ?', orgId, passId),
    one(
      `DELETE FROM pass_transfer_asset_recoveries WHERE pass_id = ? AND ${inOrgSnapshot('pass_transfer_asset_recoveries.pass_id')}`,
      passId,
      orgId,
    ),
    one(
      `DELETE FROM revisions WHERE pass_id = ? AND ${inOrgSnapshot('revisions.pass_id')}`,
      passId,
      orgId,
    ),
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

/**
 * This org's counters for the addresses (`pass-email:<mode>:org:<org>:to:<digest>`), by exact key. The platform-wide
 * ceiling and the sign-in links belong to the person's account, not to the org, and stay.
 */
export const deleteCounters = async (
  db: D1Database,
  orgId: string,
  digests: string[],
): Promise<number> => {
  const keys = digests.flatMap((d) =>
    ['live', 'test'].map((mode) => `pass-email:${mode}:org:${orgId}:to:${d}`),
  );
  return changed(
    db,
    chunk(keys, 90).map((part) =>
      stmt(db, `DELETE FROM counters WHERE key IN (${part.map(() => '?').join(', ')})`, part),
    ),
  );
};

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
