import type {
  OrgStatementDto,
  OrgStatementWithLinesDto,
  StatementDto,
  StatementKind,
  StatementLineDto,
  StatementWithLinesDto,
} from '../../../shared/contracts/billing-statements.ts';
import { OrgStatementSchema } from '../../../shared/contracts/billing-statements.ts';
import { all, first } from '../../platform/db.ts';

export interface StatementRow {
  id: string;
  org_id: string;
  kind: StatementDto['kind'];
  period_key: string;
  reissue: number;
  replaces_id: string | null;
  status: StatementDto['status'];
  revision: number;
  period_start_ms: number;
  period_end_ms: number;
  time_zone: string;
  zone_fallback: number;
  catalog_version: number;
  currency: 'usd';
  subtotal_minor: number;
  credits_minor: number;
  total_minor: number;
  rating_input_hash: string;
  rater_version: number;
  evidence_json: string;
  note: string | null;
  rated_at: number;
  approved_at: number | null;
  issued_at: number | null;
  settled_at: number | null;
  created_at: number;
}

export interface StatementLineRow {
  id: string;
  position: number;
  kind: StatementLineDto['kind'];
  timing: 'advance' | 'arrears';
  plan_id: string | null;
  to_plan_id: string | null;
  addon_id: string | null;
  meter: string | null;
  size_id: string | null;
  quantity: number | null;
  unit_minor: number | null;
  amount_minor: number;
  covers_start_ms: number;
  covers_end_ms: number;
  source_kind: 'credit' | 'purchase' | 'event_pass' | 'statement' | null;
  source_id: string | null;
  source_revision: number | null;
}

const STATEMENT_COLUMNS = `id, org_id, kind, period_key, reissue, replaces_id, status, revision, period_start_ms,
  period_end_ms, time_zone, zone_fallback, catalog_version, currency, subtotal_minor, credits_minor, total_minor,
  rating_input_hash, rater_version, evidence_json, note, rated_at, approved_at, issued_at, settled_at, created_at`;

const LINE_COLUMNS = `id, position, kind, timing, plan_id, to_plan_id, addon_id, meter, size_id, quantity, unit_minor,
  amount_minor, covers_start_ms, covers_end_ms, source_kind, source_id, source_revision`;

export const statementDto = (r: StatementRow): StatementDto => ({
  id: r.id,
  orgId: r.org_id,
  kind: r.kind,
  periodKey: r.period_key,
  reissue: r.reissue,
  replacesId: r.replaces_id,
  status: r.status,
  revision: r.revision,
  periodStartMs: r.period_start_ms,
  periodEndMs: r.period_end_ms,
  timeZone: r.time_zone,
  zoneFallback: r.zone_fallback === 1,
  catalogVersion: r.catalog_version,
  currency: r.currency,
  subtotalMinor: r.subtotal_minor,
  creditsMinor: r.credits_minor,
  totalMinor: r.total_minor,
  ratingInputHash: r.rating_input_hash,
  raterVersion: r.rater_version,
  evidence: JSON.parse(r.evidence_json) as Record<string, unknown>,
  note: r.note,
  ratedAt: r.rated_at,
  approvedAt: r.approved_at,
  issuedAt: r.issued_at,
  settledAt: r.settled_at,
  createdAt: r.created_at,
});

/** The org's view of a statement: the platform DTO without the admin-only fields. */
export const orgStatementDto = (r: StatementRow): OrgStatementDto =>
  OrgStatementSchema.parse(statementDto(r));

export const lineDto = (r: StatementLineRow): StatementLineDto => ({
  id: r.id,
  position: r.position,
  kind: r.kind,
  timing: r.timing,
  planId: r.plan_id,
  toPlanId: r.to_plan_id,
  addonId: r.addon_id,
  meter: r.meter,
  sizeId: r.size_id,
  quantity: r.quantity,
  unitMinor: r.unit_minor,
  amountMinor: r.amount_minor,
  coversStartMs: r.covers_start_ms,
  coversEndMs: r.covers_end_ms,
  source:
    r.source_kind && r.source_id
      ? { kind: r.source_kind, id: r.source_id, revision: r.source_revision }
      : null,
});

export const statementRow = (db: D1Database, orgId: string, id: string) =>
  first<StatementRow>(
    db,
    `SELECT ${STATEMENT_COLUMNS} FROM billing_statements WHERE org_id = ? AND id = ?`,
    [orgId, id],
  );

/** The statement a close or purchase wrote for this key: a retry finds it and writes nothing. */
export const statementByKey = (
  db: D1Database,
  orgId: string,
  key: { kind: StatementKind; periodKey: string; reissue: number },
) =>
  first<StatementRow>(
    db,
    `SELECT ${STATEMENT_COLUMNS} FROM billing_statements
     WHERE org_id = ? AND kind = ? AND period_key = ? AND reissue = ?`,
    [orgId, key.kind, key.periodKey, key.reissue],
  );

/** The latest final statement of a month: a close after a reopen is its next reissue. */
export const lastFinal = (db: D1Database, orgId: string, month: string) =>
  first<{ id: string; reissue: number }>(
    db,
    `SELECT id, reissue FROM billing_statements WHERE org_id = ? AND kind = 'final' AND period_key = ?
     ORDER BY reissue DESC LIMIT 1`,
    [orgId, month],
  );

/** The lines of one revision, in order. Earlier revisions are gone once a re-rate commits. */
export const statementLines = async (
  db: D1Database,
  orgId: string,
  statementId: string,
  revision: number,
) =>
  (
    await all<StatementLineRow>(
      db,
      `SELECT ${LINE_COLUMNS} FROM billing_statement_lines
       WHERE org_id = ? AND statement_id = ? AND statement_revision = ? ORDER BY position`,
      [orgId, statementId, revision],
    )
  ).map(lineDto);

export async function statementWithLines(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<StatementWithLinesDto | null> {
  const row = await statementRow(db, orgId, id);
  if (!row) return null;
  return { ...statementDto(row), lines: await statementLines(db, orgId, row.id, row.revision) };
}

/** The org's own statement once it is issued: a rated or approved one is the platform's working copy. */
export async function orgStatementWithLines(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<OrgStatementWithLinesDto | null> {
  const row = await statementRow(db, orgId, id);
  if (!row || row.status === 'rated' || row.status === 'approved') return null;
  return {
    ...orgStatementDto(row),
    lines: await statementLines(db, orgId, row.id, row.revision),
  };
}

/** One page after `after` (a `periodStartMs_id` cursor), newest period first; asks for one row more than `limit`. */
export const listStatements = async (
  db: D1Database,
  orgId: string,
  limit: number,
  after: { periodStartMs: number; id: string } | null,
) =>
  (
    await all<StatementRow>(
      db,
      `SELECT ${STATEMENT_COLUMNS} FROM billing_statements WHERE org_id = ?${
        after ? ' AND (period_start_ms < ? OR (period_start_ms = ? AND id < ?))' : ''
      } ORDER BY period_start_ms DESC, id DESC LIMIT ?`,
      after
        ? [orgId, after.periodStartMs, after.periodStartMs, after.id, limit + 1]
        : [orgId, limit + 1],
    )
  ).map(statementDto);
