import type { BADGE_END_CAUSES } from '../../../shared/contracts/scan-badges.ts';
import { all, classifyD1Error, first, run } from '../../platform/db.ts';

export type BadgeEndCause = (typeof BADGE_END_CAUSES)[number];

/** A pass linked to a staff member (`scan_staff_badges`). */
export interface StaffBadgeRow {
  id: string;
  orgId: string;
  staffId: string;
  passId: string;
  templateName: string | null;
  mode: 'live' | 'test';
  createdByUserId: string | null;
  createdAt: number;
  endedAt: number | null;
  endCause: BadgeEndCause | null;
}

interface Raw {
  id: string;
  org_id: string;
  staff_id: string;
  pass_id: string;
  template_name: string | null;
  mode: 'live' | 'test';
  created_by_user_id: string | null;
  created_at: number;
  ended_at: number | null;
  end_cause: BadgeEndCause | null;
}

const COLUMNS = `b.id, b.org_id, b.staff_id, b.pass_id, t.name AS template_name, b.mode,
  b.created_by_user_id, b.created_at, b.ended_at, b.end_cause`;
const FROM = `scan_staff_badges b JOIN passes p ON p.id = b.pass_id
  LEFT JOIN templates t ON t.id = p.template_id`;

const toRow = (r: Raw): StaffBadgeRow => ({
  id: r.id,
  orgId: r.org_id,
  staffId: r.staff_id,
  passId: r.pass_id,
  templateName: r.template_name,
  mode: r.mode,
  createdByUserId: r.created_by_user_id,
  createdAt: r.created_at,
  endedAt: r.ended_at,
  endCause: r.end_cause,
});

export interface LinkBadgeInput {
  id: string;
  staffId: string;
  passId: string;
  mode: 'live' | 'test';
  createdByUserId: string | null;
  now: number;
}

/** Why a link was refused: the pass has an active link, the person has 3, or staff or pass is not in the org and mode. */
export type LinkBadgeRefusal = 'pass_linked' | 'staff_limit' | 'not_in_org';

const REFUSALS: Record<string, LinkBadgeRefusal> = {
  badge_limit: 'staff_limit',
  badge_staff_org: 'not_in_org',
  badge_pass_org: 'not_in_org',
};

/** Links a pass to a staff member. A trigger moves the person's `auth_bump`, which ends their bindings. */
export async function linkStaffBadge(
  db: D1Database,
  orgId: string,
  input: LinkBadgeInput,
): Promise<{ ok: true } | { ok: false; refusal: LinkBadgeRefusal }> {
  try {
    await run(
      db,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [input.id, orgId, input.staffId, input.passId, input.mode, input.createdByUserId, input.now],
    );
    return { ok: true };
  } catch (error) {
    const info = classifyD1Error(error, { triggers: true });
    if (info?.kind === 'unique') return { ok: false, refusal: 'pass_linked' };
    const refusal = info?.kind === 'trigger' ? REFUSALS[info.detail] : undefined;
    if (refusal) return { ok: false, refusal };
    throw error;
  }
}

/** Ends an active link. False when it was already ended or is not this org's. */
export async function endStaffBadge(
  db: D1Database,
  orgId: string,
  input: { id: string; cause: BadgeEndCause; now: number },
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    `UPDATE scan_staff_badges SET ended_at = ?, end_cause = ?
     WHERE id = ? AND org_id = ? AND ended_at IS NULL RETURNING id`,
    [input.now, input.cause, input.id, orgId],
  );
  return row !== null;
}

/** Ends every active link of one staff member; returns how many ended. */
export async function endStaffBadgesOfStaff(
  db: D1Database,
  orgId: string,
  input: { staffId: string; cause: BadgeEndCause; now: number },
): Promise<number> {
  const rows = await all<{ id: string }>(
    db,
    `UPDATE scan_staff_badges SET ended_at = ?, end_cause = ?
     WHERE staff_id = ? AND org_id = ? AND ended_at IS NULL RETURNING id`,
    [input.now, input.cause, input.staffId, orgId],
  );
  return rows.length;
}

/** A staff member's links, newest first; active ones only unless `includeEnded`. */
export async function listStaffBadges(
  db: D1Database,
  orgId: string,
  staffId: string,
  options: { includeEnded?: boolean } = {},
): Promise<StaffBadgeRow[]> {
  const rows = await all<Raw>(
    db,
    `SELECT ${COLUMNS} FROM ${FROM}
     WHERE b.org_id = ? AND b.staff_id = ? ${options.includeEnded ? '' : 'AND b.ended_at IS NULL'}
     ORDER BY b.created_at DESC, b.id DESC LIMIT 50`,
    [orgId, staffId],
  );
  return rows.map(toRow);
}

/** The pass's active link, if any. */
export async function findActiveBadgeByPass(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<StaffBadgeRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM ${FROM} WHERE b.org_id = ? AND b.pass_id = ? AND b.ended_at IS NULL`,
    [orgId, passId],
  );
  return row ? toRow(row) : null;
}

/** A link by id, ended or not. */
export async function findStaffBadge(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<StaffBadgeRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM ${FROM} WHERE b.org_id = ? AND b.id = ?`,
    [orgId, id],
  );
  return row ? toRow(row) : null;
}

/** How many active links the staff member has (at most 3). */
export async function countActiveBadges(
  db: D1Database,
  orgId: string,
  staffId: string,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM scan_staff_badges WHERE org_id = ? AND staff_id = ? AND ended_at IS NULL',
    [orgId, staffId],
  );
  return row?.n ?? 0;
}
