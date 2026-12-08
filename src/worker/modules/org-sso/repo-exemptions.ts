import { all, batch, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt, auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';

export interface ExemptionRow {
  user_id: string;
  name: string | null;
  email: string;
  created_at: number;
  created_by: string;
}

export const listExemptions = (db: D1Database, orgId: string) =>
  all<ExemptionRow>(
    db,
    `SELECT x.user_id, u.name, u.primary_email AS email, x.created_at, x.created_by
     FROM org_sso_exemptions x JOIN users u ON u.id = x.user_id
     WHERE x.org_id = ? ORDER BY x.created_at, x.user_id`,
    [orgId],
  );

/** The trigger aborts at the limit or when the person is no active org admin: the caller maps the error. */
export async function insertExemption(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  by: string,
  audit: AuditEntry,
): Promise<void> {
  const db = ctx.env.DB;
  await batch(db, [
    stmt(
      db,
      'INSERT INTO org_sso_exemptions (org_id, user_id, created_by, created_at) VALUES (?, ?, ?, ?)',
      [orgId, userId, by, ctx.clock.now()],
    ),
    auditStmt(db, ctx, audit),
  ]);
}

/** True when the row existed; its audit row commits with it. */
export async function deleteExemption(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  audit: AuditEntry,
): Promise<boolean> {
  const db = ctx.env.DB;
  const here = 'EXISTS (SELECT 1 FROM org_sso_exemptions WHERE org_id = ? AND user_id = ?)';
  const results = await batch(db, [
    auditStmtWhere(db, ctx, audit, here, [orgId, userId]),
    stmt(db, 'DELETE FROM org_sso_exemptions WHERE org_id = ? AND user_id = ?', [orgId, userId]),
  ]);
  return (results[1]?.meta.changes ?? 0) > 0;
}

/** The first use of this session in this org: true when this call recorded it, with its audit row in the batch. */
export async function recordExemptionUse(
  ctx: ServiceContext,
  orgId: string,
  sessionIdHash: string,
  audit: AuditEntry,
): Promise<boolean> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const results = await batch(db, [
    stmt(
      db,
      'INSERT OR IGNORE INTO org_sso_exemption_uses (session_id_hash, org_id, used_at) VALUES (?, ?, ?)',
      [sessionIdHash, orgId, now],
    ),
    auditStmtWhere(db, ctx, audit, 'changes() > 0', []),
  ]);
  return (results[0]?.meta.changes ?? 0) > 0;
}
