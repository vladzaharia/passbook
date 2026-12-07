import {
  all,
  batch,
  classifyD1Error,
  containsMatch,
  first,
  run,
  type SqlValue,
  stmt,
} from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';
import { ACCEPTED_LINK, openLink, type RequestRow, selectColumns } from './repo-state.ts';

export type { RequestRow } from './repo-state.ts';

export interface ListQuery {
  state: 'pending' | 'invited' | 'done' | 'declined' | 'all';
  q?: string | undefined;
  after?: { createdAt: number; id: string } | undefined;
  limit: number;
  now: number;
}

/** Newest request first (creation time, which a resubmit does not move); the state is derived, so the filter wraps the select. */
export function listRequests(db: D1Database, q: ListQuery) {
  const cols = selectColumns(q.now);
  const where: string[] = ['1 = 1'];
  const params: SqlValue[] = [];
  if (q.q) {
    const m = ['r.email', 'r.name', 'r.org_name'].map((c) => containsMatch(c, q.q as string));
    where.push(`(${m.map((x) => x.sql).join(' OR ')})`);
    for (const x of m) params.push(...x.params);
  }
  if (q.after) {
    where.push('(r.created_at < ? OR (r.created_at = ? AND r.id > ?))');
    params.push(q.after.createdAt, q.after.createdAt, q.after.id);
  }
  const outer = q.state === 'all' ? '' : 'WHERE state = ?';
  return all<RequestRow>(
    db,
    `SELECT * FROM (SELECT ${cols.sql} FROM access_requests r WHERE ${where.join(' AND ')})
     ${outer} ORDER BY created_at DESC, id LIMIT ?`,
    [...cols.params, ...params, ...(q.state === 'all' ? [] : [q.state]), q.limit],
  );
}

/** Pending requests overall, for the nav badge. */
export async function countPending(db: D1Database, now: number): Promise<number> {
  const open = openLink(now);
  const row = await first<{ n: number }>(
    db,
    `SELECT count(*) AS n FROM access_requests r WHERE r.status = 'open' AND NOT ${ACCEPTED_LINK} AND NOT ${open.sql}`,
    open.params,
  );
  return row?.n ?? 0;
}

export function requestById(db: D1Database, id: string, now: number) {
  const cols = selectColumns(now);
  return first<RequestRow>(db, `SELECT ${cols.sql} FROM access_requests r WHERE r.id = ?`, [
    ...cols.params,
    id,
  ]);
}

export interface InvitationRow {
  id: string;
  created_at: number;
  state: 'pending' | 'accepted' | 'expired' | 'revoked';
}

/** Declines a pending request: the fence is in the UPDATE, and the audit row follows only a change. */
export async function declineRow(
  db: D1Database,
  ctx: ServiceContext,
  id: string,
  now: number,
  entry: AuditEntry,
): Promise<number> {
  const open = openLink(now);
  const [res] = await batch(db, [
    stmt(
      db,
      `UPDATE access_requests AS r SET status = 'declined', declined_at = ?, updated_at = ?
       WHERE r.id = ? AND r.status = 'open' AND NOT ${ACCEPTED_LINK} AND NOT ${open.sql}`,
      [now, now, id, ...open.params],
    ),
    auditStmtWhere(db, ctx, entry, 'changes() > 0', []),
  ]);
  return res?.meta.changes ?? 0;
}

/** Reopens a declined request; false when another open request from the address exists. */
export async function reopenRow(
  db: D1Database,
  ctx: ServiceContext,
  id: string,
  now: number,
  entry: AuditEntry,
): Promise<{ changes: number; clash: boolean }> {
  try {
    const [res] = await batch(db, [
      stmt(
        db,
        `UPDATE access_requests SET status = 'open', declined_at = NULL, decline_mail = 'none', updated_at = ?
         WHERE id = ? AND status = 'declined'`,
        [now, id],
      ),
      auditStmtWhere(db, ctx, entry, 'changes() > 0', []),
    ]);
    return { changes: res?.meta.changes ?? 0, clash: false };
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') return { changes: 0, clash: true };
    throw error;
  }
}

/** Removes a request in any state; its invitations keep the dangling id. */
export async function deleteRow(
  db: D1Database,
  ctx: ServiceContext,
  id: string,
  entry: AuditEntry,
): Promise<number> {
  const [res] = await batch(db, [
    stmt(db, 'DELETE FROM access_requests WHERE id = ?', [id]),
    auditStmtWhere(db, ctx, entry, 'changes() > 0', []),
  ]);
  return res?.meta.changes ?? 0;
}

export const setDeclineMail = (
  db: D1Database,
  id: string,
  outcome: 'sent' | 'failed',
  now: number,
) =>
  run(
    db,
    `UPDATE access_requests SET decline_mail = ?, updated_at = ? WHERE id = ? AND status = 'declined'`,
    [outcome, now, id],
  );
