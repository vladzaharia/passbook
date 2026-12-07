import { all, first, type SqlValue, stmt } from '../../platform/db.ts';

type Db = D1Database;
export type Mode = 'live' | 'test';

export interface AgreementRow {
  id: string;
  orgId: string;
  mode: Mode;
  kind: 'agreement' | 'waiver';
  title: string;
  minors: 'none' | 'guardian';
  archivedAt: number | null;
}

export interface VersionRow {
  id: string;
  agreementId: string;
  version: number;
  title: string;
  body: string;
  publishedAt: number | null;
  requiresReaccept: boolean;
}

interface RawAgreement {
  id: string;
  org_id: string;
  mode: Mode;
  kind: AgreementRow['kind'];
  title: string;
  minors: AgreementRow['minors'];
  archived_at: number | null;
}

interface RawVersion {
  id: string;
  agreement_id: string;
  version: number;
  title: string;
  body: string;
  published_at: number | null;
  requires_reaccept: number;
}

const AGREEMENT_COLUMNS = 'id, org_id, mode, kind, title, minors, archived_at';
const VERSION_COLUMNS = 'id, agreement_id, version, title, body, published_at, requires_reaccept';

const toAgreement = (r: RawAgreement): AgreementRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  kind: r.kind,
  title: r.title,
  minors: r.minors,
  archivedAt: r.archived_at,
});

const toVersion = (r: RawVersion): VersionRow => ({
  id: r.id,
  agreementId: r.agreement_id,
  version: r.version,
  title: r.title,
  body: r.body,
  publishedAt: r.published_at,
  requiresReaccept: r.requires_reaccept === 1,
});

/** An agreement by id, whatever its org or mode: the route proves the caller's org and mode next. */
export async function agreementById(db: Db, id: string): Promise<AgreementRow | null> {
  const row = await first<RawAgreement>(
    db,
    `SELECT ${AGREEMENT_COLUMNS} FROM scan_agreements WHERE id = ?`,
    [id],
  );
  return row ? toAgreement(row) : null;
}

export async function listAgreementRows(
  db: Db,
  q: {
    orgId: string;
    mode: Mode;
    kind?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  },
): Promise<AgreementRow[]> {
  const params: SqlValue[] = [q.orgId, q.mode];
  let where = 'org_id = ? AND mode = ?';
  if (q.kind) {
    where += ' AND kind = ?';
    params.push(q.kind);
  }
  if (q.cursor) {
    where += ' AND id < ?';
    params.push(q.cursor);
  }
  params.push(q.limit + 1);
  const rows = await all<RawAgreement>(
    db,
    `SELECT ${AGREEMENT_COLUMNS} FROM scan_agreements WHERE ${where} ORDER BY id DESC LIMIT ?`,
    params,
  );
  return rows.map(toAgreement);
}

/** The latest published version of each agreement, by agreement id. */
export async function currentVersions(
  db: Db,
  agreementIds: readonly string[],
): Promise<Map<string, VersionRow>> {
  if (agreementIds.length === 0) return new Map();
  const rows = await all<RawVersion>(
    db,
    `SELECT ${VERSION_COLUMNS} FROM scan_agreement_versions v
      WHERE v.agreement_id IN (SELECT value FROM json_each(?)) AND v.published_at IS NOT NULL
        AND v.version = (SELECT max(x.version) FROM scan_agreement_versions x
          WHERE x.agreement_id = v.agreement_id AND x.published_at IS NOT NULL)`,
    [JSON.stringify(agreementIds)],
  );
  return new Map(rows.map((r) => [r.agreement_id, toVersion(r)]));
}

export async function versionRows(
  db: Db,
  agreementId: string,
  page: { before?: number; limit?: number } = {},
): Promise<VersionRow[]> {
  const rows = await all<RawVersion>(
    db,
    `SELECT ${VERSION_COLUMNS} FROM scan_agreement_versions WHERE agreement_id = ? AND version < ?
     ORDER BY version DESC LIMIT ?`,
    [agreementId, page.before ?? Number.MAX_SAFE_INTEGER, page.limit ?? 1000],
  );
  return rows.map(toVersion);
}

export async function versionByNumber(
  db: Db,
  agreementId: string,
  version: number,
): Promise<VersionRow | null> {
  const row = await first<RawVersion>(
    db,
    `SELECT ${VERSION_COLUMNS} FROM scan_agreement_versions WHERE agreement_id = ? AND version = ?`,
    [agreementId, version],
  );
  return row ? toVersion(row) : null;
}

export function insertAgreementStmt(
  db: Db,
  r: AgreementRow & { now: number },
): D1PreparedStatement {
  return stmt(
    db,
    `INSERT INTO scan_agreements (id, org_id, mode, kind, title, minors, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [r.id, r.orgId, r.mode, r.kind, r.title, r.minors, r.now, r.now],
  );
}

export function updateAgreementStmt(
  db: Db,
  id: string,
  set: { title?: string; minors?: string; archivedAt?: number | null },
  now: number,
): D1PreparedStatement {
  const cols: string[] = ['updated_at = ?'];
  const params: SqlValue[] = [now];
  if (set.title !== undefined) {
    cols.push('title = ?');
    params.push(set.title);
  }
  if (set.minors !== undefined) {
    cols.push('minors = ?');
    params.push(set.minors);
  }
  if (set.archivedAt !== undefined) {
    cols.push('archived_at = ?');
    params.push(set.archivedAt);
  }
  return stmt(db, `UPDATE scan_agreements SET ${cols.join(', ')} WHERE id = ?`, [...params, id]);
}

/** The next version number is taken in the statement, so two drafts at once collide on the unique key. */
export function insertVersionStmt(
  db: Db,
  r: {
    id: string;
    agreement: AgreementRow;
    title: string;
    body: string;
    requiresReaccept: boolean;
    now: number;
  },
): D1PreparedStatement {
  return stmt(
    db,
    `INSERT INTO scan_agreement_versions
       (id, agreement_id, org_id, mode, version, title, body, requires_reaccept, created_at)
     SELECT ?, ?, ?, ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ?
       FROM scan_agreement_versions WHERE agreement_id = ?`,
    [
      r.id,
      r.agreement.id,
      r.agreement.orgId,
      r.agreement.mode,
      r.title,
      r.body,
      r.requiresReaccept,
      r.now,
      r.agreement.id,
    ],
  );
}

/** Only a draft publishes: the guard keeps a published version's time. */
export function publishVersionStmt(db: Db, versionId: string, now: number): D1PreparedStatement {
  return stmt(
    db,
    'UPDATE scan_agreement_versions SET published_at = ? WHERE id = ? AND published_at IS NULL',
    [now, versionId],
  );
}

export const touchAgreementStmt = (db: Db, id: string, now: number): D1PreparedStatement =>
  stmt(db, 'UPDATE scan_agreements SET updated_at = ? WHERE id = ?', [now, id]);

/** The guard keeps a published version's words: the trigger refuses the same write. */
export function updateDraftStmt(
  db: Db,
  versionId: string,
  r: { title: string; body: string; requiresReaccept: boolean },
): D1PreparedStatement {
  return stmt(
    db,
    `UPDATE scan_agreement_versions SET title = ?, body = ?, requires_reaccept = ?
      WHERE id = ? AND published_at IS NULL`,
    [r.title, r.body, r.requiresReaccept, versionId],
  );
}

/** Whether a live kiosk of this org and mode asks guests to accept this agreement. */
export async function usedByKiosk(
  db: Db,
  orgId: string,
  mode: Mode,
  agreementId: string,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM scanners s WHERE s.org_id = ? AND s.mode = ? AND s.revoked_at IS NULL
       AND s.device_role = 'kiosk' AND json_valid(s.settings)
       AND EXISTS (SELECT 1 FROM json_each(s.settings, '$.kiosk.walkIn.agreementIds') j WHERE j.value = ?)
     LIMIT 1`,
    [orgId, mode, agreementId],
  );
  return row !== null;
}
