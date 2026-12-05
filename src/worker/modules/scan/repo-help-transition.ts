import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanHelpState } from '../../../shared/contracts/scan-help.ts';
import { batch, first, run, type SqlValue, stmt } from '../../platform/db.ts';
import { RACE_HELP_TRANSITION } from './race-tags.ts';
import { APPROVE_AS_COUNT_SQL, approveAsUsed } from './repo-approvers.ts';
import { liveBindingSql } from './repo-staff-binding-check.ts';

export interface HelpAt {
  orgId: string;
  mode: Mode;
  id: string;
  from: readonly ScanHelpState[];
  version: number;
  /** Fences a step out of open or claimed to a request still in time; only the expiry itself passes null. */
  now: number | null;
  /** A staff decider's sign-in must still stand, at the epoch the guard proved, in the same statement. */
  binding?: { scannerId: string; staffId: string; epoch: number; now: number };
}

/** The approver's hourly cap, checked inside the same statement that writes the approval. */
export interface HelpCap {
  staffId: string | null;
  userId: string | null;
  since: number;
  limit: number;
}

export const APPROVED = `resolved_by IN ('responder','admin') AND state IN ('approved','used','expired')`;

function transitionStmt(
  db: D1Database,
  at: HelpAt,
  set: Record<string, SqlValue>,
  cap: HelpCap | null,
): D1PreparedStatement {
  const columns = Object.keys(set);
  for (const name of columns)
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  const marks = at.from.map(() => '?').join(',');
  const live = liveBindingSql('d', 's', at.binding?.now ?? 0);
  return stmt(
    db,
    `${RACE_HELP_TRANSITION} UPDATE scan_help_requests SET ${columns.map((c) => `${c}=?`).join(', ')}${columns.length ? ', ' : ''}version=version+1
     WHERE id=? AND org_id=? AND mode=? AND state IN (${marks}) AND version=?${at.now === null ? '' : ' AND expires_at>?'}${
       cap
         ? ` AND (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=? AND mode=? AND decided_at>? AND ${APPROVED}
              AND decided_by_staff_id IS ? AND decided_by_user_id IS ?)
              + (${APPROVE_AS_COUNT_SQL}) < ?`
         : ''
     }${
       at.binding
         ? ` AND EXISTS (SELECT 1 FROM scanners d, scan_staff s WHERE d.id=? AND d.org_id=? AND d.mode=?
              AND d.revoked_at IS NULL AND d.device_role='scan' AND d.staff_id=? AND s.id=d.staff_id AND s.org_id=d.org_id
              AND s.auth_epoch=? AND ${live.sql})`
         : ''
     } RETURNING id`,
    [
      ...columns.map((c) => set[c]),
      at.id,
      at.orgId,
      at.mode,
      ...at.from,
      at.version,
      ...(at.now === null ? [] : [at.now]),
      ...(cap
        ? [
            at.orgId,
            at.mode,
            cap.since,
            cap.staffId,
            cap.userId,
            at.orgId,
            at.mode,
            cap.since,
            cap.staffId,
            cap.staffId,
            cap.limit,
          ]
        : []),
      ...(at.binding
        ? [
            at.binding.scannerId,
            at.orgId,
            at.mode,
            at.binding.staffId,
            at.binding.epoch,
            ...live.params,
          ]
        : []),
    ],
  );
}

/** One conditional step on (id, state, version): whether it applied. */
export async function transitionHelp(
  db: D1Database,
  at: HelpAt,
  set: Record<string, SqlValue>,
): Promise<boolean> {
  const done = await transitionStmt(db, at, set, null).all();
  // Counted from RETURNING: D1's `changes` also counts the feed row a trigger writes.
  return (done.results?.length ?? 0) === 1;
}

/**
 * A decision and its audit row in one batch: the audit statement writes only if the transition applied
 * (`audit` receives the condition for that), so they commit together or not at all.
 */
export async function decideHelp(
  db: D1Database,
  at: HelpAt,
  set: Record<string, SqlValue> & { state: string },
  cap: HelpCap | null,
  audit:
    | ((applied: {
        sql: string;
        params: SqlValue[];
      }) => D1PreparedStatement | D1PreparedStatement[])
    | null,
): Promise<boolean> {
  const applied = {
    sql: `EXISTS (SELECT 1 FROM scan_help_requests WHERE id=? AND org_id=? AND version=? AND state=?
      AND decided_by_scanner_id IS ? AND decided_by_staff_id IS ? AND decided_at IS ?)`,
    params: [
      at.id,
      at.orgId,
      at.version + 1,
      set.state,
      set.decided_by_scanner_id ?? null,
      set.decided_by_staff_id ?? null,
      set.decided_at ?? null,
    ] as SqlValue[],
  };
  const statements = [transitionStmt(db, at, set, cap)];
  if (audit) statements.push(...[audit(applied)].flat());
  const [done] = await batch(db, statements);
  return (done?.results?.length ?? 0) === 1;
}

/** A withdrawn grant and its audit row in one batch; the audit writes only if the transition applied. */
export async function withdrawGrant(
  db: D1Database,
  at: HelpAt,
  withdrawnAt: number,
  audit: (applied: { sql: string; params: SqlValue[] }) => D1PreparedStatement,
): Promise<boolean> {
  const applied = {
    sql: `EXISTS (SELECT 1 FROM scan_help_requests WHERE id=? AND org_id=? AND version=? AND state='cancelled' AND withdrawn_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='scan.help.withdrawn' AND target_type='scan_help_request' AND target_id=?)`,
    params: [at.id, at.orgId, at.version + 1, at.id] as SqlValue[],
  };
  const [done] = await batch(db, [
    transitionStmt(db, at, { state: 'cancelled', withdrawn_at: withdrawnAt }, null),
    audit(applied),
  ]);
  return (done?.results?.length ?? 0) === 1;
}

/** Approvals one approver (a staff member, or an admin) decided since `since`; a staff member's Approve as counts with them (D16, D29). */
export async function approvalsSince(
  db: D1Database,
  at: { orgId: string; mode: Mode; staffId: string | null; userId: string | null; since: number },
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM scan_help_requests WHERE org_id=? AND mode=? AND decided_at>?
       AND ${APPROVED} AND (decided_by_staff_id IS ? AND decided_by_user_id IS ?)`,
    [at.orgId, at.mode, at.since, at.staffId, at.userId],
  );
  const viaApproveAs = at.staffId ? await approveAsUsed(db, { ...at, staffId: at.staffId }) : 0;
  return (row?.n ?? 0) + viaApproveAs;
}

/** A signed-out or expired claimer's claims go back to open, so someone else can take them. */
export async function releaseClaims(
  db: D1Database,
  at: { orgId: string; scannerId: string; staffId: string },
): Promise<number> {
  const done = await run(
    db,
    `UPDATE scan_help_requests SET state='open', claimed_by_staff_id=NULL, claimed_by_scanner_id=NULL,
       claimed_at=NULL, version=version+1
     WHERE org_id=? AND state='claimed' AND claimed_by_scanner_id=? AND claimed_by_staff_id=?`,
    [at.orgId, at.scannerId, at.staffId],
  );
  return done.changes;
}
