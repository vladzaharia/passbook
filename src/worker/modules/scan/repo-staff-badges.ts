import type { BADGE_END_CAUSES } from '../../../shared/contracts/scan-badges.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all, classifyD1Error, first } from '../../platform/db.ts';
import type { SetupCodeColumns } from './repo-badge-setup.ts';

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
  /** `rolling` when the pass has a rolling code, else `static`. */
  factor: 'rolling' | 'static';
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
  factor: 'rolling' | 'static';
}

const COLUMNS = `b.id, b.org_id, b.staff_id, b.pass_id, t.name AS template_name, b.mode,
  b.created_by_user_id, b.created_at, b.ended_at, b.end_cause,
  CASE WHEN r.pass_id IS NULL THEN 'static' ELSE 'rolling' END AS factor`;
const FROM = `scan_staff_badges b JOIN passes p ON p.id = b.pass_id
  LEFT JOIN templates t ON t.id = p.template_id
  LEFT JOIN pass_rolling r ON r.pass_id = b.pass_id`;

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
  factor: r.factor,
});

export interface LinkBadgeInput {
  id: string;
  staffId: string;
  passId: string;
  createdByUserId: string | null;
  now: number;
  /** The setup code issued with the link (BO3). */
  setup?: SetupCodeColumns;
}

/** Why a link was refused: the pass has an active link, the person has 3, or staff or pass is not in the org and mode. */
export type LinkBadgeRefusal = 'pass_linked' | 'staff_limit' | 'not_in_org';

const REFUSALS: Record<string, LinkBadgeRefusal> = {
  badge_limit: 'staff_limit',
  badge_staff_org: 'not_in_org',
  badge_pass_org: 'not_in_org',
  badge_pass_linked: 'pass_linked',
};

/**
 * Names the refusal a failed link batch carries, or null for any other error (rethrow it). A trigger
 * moves the person's `auth_bump` with the link, which ends their bindings.
 */
export function classifyBadgeLinkError(error: unknown): LinkBadgeRefusal | null {
  const info = classifyD1Error(error, { triggers: true });
  if (info?.kind === 'unique') return 'pass_linked';
  return info?.kind === 'trigger' ? (REFUSALS[info.detail] ?? null) : null;
}

/** Links a pass to a staff member in the grant's org and mode. Never REPLACE: a trigger refuses it. */
export const addStaffBadgeLink = (g: Grant, input: LinkBadgeInput): GrantedStatement =>
  g.insertSelect(
    'scan_staff_badges',
    [
      'id',
      'staff_id',
      'pass_id',
      'created_by_user_id',
      'created_at',
      'setup_code_hash',
      'setup_mac_version',
      'setup_issued_at',
      'setup_expires_at',
      'setup_issued_by_user_id',
    ],
    [
      input.id,
      input.staffId,
      input.passId,
      input.createdByUserId,
      input.now,
      input.setup?.hash ?? null,
      input.setup?.macVersion ?? null,
      input.setup?.issuedAt ?? null,
      input.setup?.expiresAt ?? null,
      input.setup?.issuedByUserId ?? null,
    ],
  );

/** Records one tag binding the link accepted (0451); written with the link, in its grant, never changed. */
export const addStaffBadgeTag = (
  g: Grant,
  input: { badgeId: string; bindingId: string; now: number },
): GrantedStatement =>
  g.insertSelect(
    'scan_staff_badge_tags',
    ['badge_id', 'binding_id', 'created_at'],
    [input.badgeId, input.bindingId, input.now],
  );

/** Ends one active link; a link already ended or not the tenant's changes nothing. */
export const addStaffBadgeEnd = (
  g: Grant,
  input: { id: string; cause: BadgeEndCause; now: number },
): GrantedStatement =>
  g.update('scan_staff_badges', {
    set: { ended_at: input.now, end_cause: input.cause },
    where: { id: input.id, ended_at: null },
    returning: ['id'],
  });

/** Ends every active link of one staff member in the grant's mode. */
export const addStaffBadgesEndOfStaff = (
  g: Grant,
  input: { staffId: string; cause: BadgeEndCause; now: number },
): GrantedStatement =>
  g.update('scan_staff_badges', {
    set: { ended_at: input.now, end_cause: input.cause },
    where: { staff_id: input.staffId, ended_at: null },
    returning: ['id'],
  });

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

/** The pass's active link in this mode, if any. */
export async function findActiveBadgeByPass(
  db: D1Database,
  orgId: string,
  passId: string,
  mode: 'live' | 'test',
): Promise<StaffBadgeRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM ${FROM} WHERE b.org_id = ? AND b.pass_id = ? AND b.mode = ? AND b.ended_at IS NULL`,
    [orgId, passId, mode],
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

/** Whether a holder notice with this message id is already in the outbox for the pass (a replayed job). */
export async function badgeNoticeFiled(
  db: D1Database,
  passId: string,
  messageId: string,
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    `SELECT id FROM outbox WHERE pass_id = ? AND kind = 'email'
       AND json_extract(payload, '$.badgeNotice.messageId') = ?`,
    [passId, messageId],
  );
  return row !== null;
}

/** How many badges the staff member ever had, ended ones included. */
export async function countBadgesEver(
  db: D1Database,
  orgId: string,
  staffId: string,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM scan_staff_badges WHERE org_id = ? AND staff_id = ?',
    [orgId, staffId],
  );
  return row?.n ?? 0;
}

/**
 * The staff member has never had a badge, in any mode; a link that lands first refuses the batch.
 * It borrows the `limit` reason: the PIN reset grant has no other limit check, so the caller maps that code alone.
 */
export const neverHadBadge = (staffId: string): Check =>
  tenantCheck(
    'limit',
    'NOT EXISTS (SELECT 1 FROM scan_staff_badges b WHERE b.staff_id = ? AND b.org_id = {org})',
    [staffId],
  );
