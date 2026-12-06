import type { SqlValue } from '../../platform/db.ts';
import { UnavailableError } from '../../platform/errors.ts';
import { type ScanReadAuthority, scanAuthorizedStmt, scanRead } from './repo-read-authority.ts';

export interface IdentifyFilter {
  scannerId?: string | undefined;
  staffId?: string | undefined;
  passId?: string | undefined;
  templateId?: string | undefined;
  /** `ok` and `refused` map to the identify outcomes; the other scan outcomes match nothing. */
  outcome?: string | undefined;
  /** A pass title fragment, console reads only. */
  q?: string | undefined;
  reason?: string | undefined;
  from?: number | undefined;
  to?: number | undefined;
  /** An event holds no identifies. */
  eventId?: string | undefined;
  /** `(at, id)` of the last row of the previous page. */
  after?: { at: number; id: string } | undefined;
  id?: string | undefined;
  limit: number;
}

export interface IdentifyRaw {
  id: string;
  org_id: string;
  at: number;
  outcome: 'identified' | 'not_found' | 'refused';
  reason: string | null;
  via: 'scan' | 'lookup' | 'help';
  method: string | null;
  pass_id: string | null;
  template_id: string | null;
  scanner_id: string | null;
  scanner_name: string | null;
  used_scan_id: string | null;
  pass_title: string | null;
  template_name: string | null;
  staff_id: string | null;
  staff_name: string | null;
  api_key_id: string | null;
}

const OUTCOMES: Record<string, string> = { ok: 'identified', refused: 'refused' };

function where(f: IdentifyFilter): { sql: string; params: SqlValue[] } {
  const clauses: string[] = [];
  const params: SqlValue[] = [];
  const add = (sql: string, ...values: SqlValue[]) => {
    clauses.push(sql);
    params.push(...values);
  };
  if (f.id !== undefined) add('i.id = ?', f.id);
  if (f.scannerId !== undefined) add('i.scanner_id = ?', f.scannerId);
  if (f.staffId !== undefined) add('i.staff_id = ?', f.staffId);
  if (f.passId !== undefined) add('i.pass_id = ?', f.passId);
  if (f.templateId !== undefined) add('i.template_id = ?', f.templateId);
  if (f.reason !== undefined) add('i.reason = ?', f.reason);
  if (f.eventId !== undefined) clauses.push('0');
  if (f.outcome !== undefined) {
    const mapped = OUTCOMES[f.outcome];
    if (mapped) add('i.outcome = ?', mapped);
    else clauses.push('0');
  }
  if (f.q) add(`p.display_title LIKE ? ESCAPE '\\'`, `%${f.q.replace(/[\\%_]/g, '\\$&')}%`);
  if (f.from !== undefined) add('i.at >= ?', f.from);
  if (f.to !== undefined) add('i.at <= ?', f.to);
  if (f.after) add('(i.at, i.id) < (?, ?)', f.after.at, f.after.id);
  return { sql: clauses.length ? ` AND ${clauses.join(' AND ')}` : '', params };
}

/** Identify rows, newest first, with the names the Console shows. Same fence as the scan history. */
export async function listIdentifyRows(
  db: D1Database,
  auth: ScanReadAuthority,
  f: IdentifyFilter,
): Promise<{ authorized: boolean; rows: IdentifyRaw[] }> {
  const w = where(f);
  const page = scanRead(
    db,
    auth,
    `SELECT i.id, i.org_id, i.at, i.outcome, i.reason, i.via, i.method, i.pass_id, i.template_id,
       i.scanner_id, sc.name AS scanner_name, i.used_scan_id, p.display_title AS pass_title,
       t.name AS template_name, i.staff_id, st.name AS staff_name, i.api_key_id
     FROM ${auth.rows}scan_identifies i
     LEFT JOIN passes p ON p.id = i.pass_id AND p.org_id = i.org_id AND p.mode = i.mode
     LEFT JOIN templates t ON t.id = i.template_id AND (t.org_id IS NULL OR t.org_id = i.org_id)
     LEFT JOIN scanners sc ON sc.id = i.scanner_id AND sc.org_id = i.org_id AND sc.mode = i.mode
     LEFT JOIN scan_staff st ON st.id = i.staff_id AND st.org_id = i.org_id
     WHERE ${auth.present} AND ${auth.tenantOnce('i', 'scan_identifies')}${w.sql}
     ORDER BY i.at DESC, i.id DESC LIMIT ?`,
    [...w.params, f.limit],
  );
  const [authorized, result] = await db.batch([scanAuthorizedStmt(db, auth), page]);
  const ok = (authorized?.results[0] as { authorized: number } | undefined)?.authorized === 1;
  if (ok && !Array.isArray(result?.results))
    throw new UnavailableError(
      'Scan history is unavailable. Try again.',
      'SCAN_HISTORY_UNAVAILABLE',
    );
  return { authorized: ok, rows: ok ? (result?.results as unknown as IdentifyRaw[]) : [] };
}

/** The org of one identify row, to pick the authority a detail read runs under. */
export async function identifyOrgOf(db: D1Database, id: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT org_id FROM scan_identifies WHERE id = ?')
    .bind(id)
    .first<{ org_id: string }>();
  return row?.org_id ?? null;
}
