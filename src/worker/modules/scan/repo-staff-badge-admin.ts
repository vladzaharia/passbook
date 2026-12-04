import { type Check, tenantMatch } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';

/** Active passes of one template in the org and mode whose member number hashes to `lookupHash`; at most 2. */
export async function passesByMember(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  templateId: string,
  lookupHash: string,
): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM passes WHERE org_id = ? AND mode = ? AND template_id = ? AND lookup_hash = ?
       AND status = 'active' AND deleted_at IS NULL AND removed_at IS NULL AND test_data_quarantined = 0
     ORDER BY id LIMIT 2`,
    [orgId, mode, templateId, lookupHash],
  );
  return rows.map((r) => r.id);
}

export interface BadgeHolderRow {
  email: string | null;
  /** A credential transfer is staged: the pass is not claimed yet. */
  pending: boolean;
  /** Not deleted, removed, voided or quarantined (a pending transfer aside). */
  live: boolean;
}

/** The holder email of a pass in the org and mode, and whether a transfer is staged on it. */
export async function badgeHolderOf(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  passId: string,
): Promise<BadgeHolderRow | null> {
  const row = await first<{ holder_email: string | null; pending: number; live: number }>(
    db,
    `SELECT p.holder_email,
       EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending') AS pending,
       (p.deleted_at IS NULL AND p.removed_at IS NULL AND p.status = 'active' AND p.test_data_quarantined = 0) AS live
     FROM passes p WHERE p.org_id = ? AND p.mode = ? AND p.id = ?`,
    [orgId, mode, passId],
  );
  return row ? { email: row.holder_email, pending: row.pending === 1, live: row.live === 1 } : null;
}

/** Holder emails of the staff member's other active badges' passes (at most 2 other badges). */
export async function otherBadgeHolders(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  staffId: string,
  passId: string,
): Promise<string[]> {
  const rows = await all<{ holder_email: string }>(
    db,
    `SELECT p.holder_email FROM scan_staff_badges b JOIN passes p ON p.id = b.pass_id
     WHERE b.org_id = ? AND b.mode = ? AND b.staff_id = ? AND b.ended_at IS NULL AND b.pass_id != ?
       AND p.holder_email IS NOT NULL AND trim(p.holder_email) != ''`,
    [orgId, mode, staffId, passId],
  );
  return rows.map((r) => r.holder_email);
}

const HOLDER_SET = `p.holder_email IS NOT NULL AND trim(p.holder_email) != ''
  AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')`;

/**
 * Grant check, read inside the link's batch: the pass has a holder email and no staged transfer.
 * Reason `release` (409), told apart in the grant's `codes` as `BADGE_PASS_NO_HOLDER`.
 */
export function badgeHolderSet(passId: string): Check {
  return {
    reason: 'release',
    ok: (b, scope) =>
      `EXISTS (SELECT 1 FROM passes p WHERE p.id = ${b.bind(passId)} AND ${tenantMatch('passes', 'p', scope, 'a')} AND ${HOLDER_SET})`,
  };
}

/**
 * Grant check, read inside the link's batch: no other active badge of the person is on a pass with a
 * different holder email (trimmed, ASCII lower-cased: stricter than the service's NFC compare, so a
 * difference the service missed still refuses). Reason `retention` (409), `BADGE_HOLDER_MISMATCH` in `codes`.
 */
export function badgeHolderMatches(passId: string, staffId: string): Check {
  return {
    reason: 'retention',
    ok: (b, scope) =>
      `NOT EXISTS (SELECT 1 FROM passes p, scan_staff_badges o, passes q
        WHERE p.id = ${b.bind(passId)} AND ${tenantMatch('passes', 'p', scope, 'a')}
          AND o.staff_id = ${b.bind(staffId)} AND o.ended_at IS NULL AND o.pass_id != p.id
          AND ${tenantMatch('scan_staff_badges', 'o', scope, 'a')}
          AND q.id = o.pass_id AND q.holder_email IS NOT NULL AND trim(q.holder_email) != ''
          AND lower(trim(q.holder_email)) != lower(trim(p.holder_email)))`,
  };
}

/** Who a badge notice goes to and what it names: the pass holder's email and its template's name. */
export async function badgePassNotice(
  db: D1Database,
  orgId: string,
  passId: string,
  mode: 'live' | 'test',
): Promise<{ holderEmail: string | null; templateName: string | null } | null> {
  const row = await first<{ holder_email: string | null; template_name: string | null }>(
    db,
    `SELECT p.holder_email, t.name AS template_name FROM passes p
     LEFT JOIN templates t ON t.id = p.template_id
     WHERE p.org_id = ? AND p.id = ? AND p.mode = ? AND p.deleted_at IS NULL`,
    [orgId, passId, mode],
  );
  return row ? { holderEmail: row.holder_email, templateName: row.template_name } : null;
}

/** Active bindings on the pass itself, or on its owner (a user binding), in the pass's org and mode. */
const BADGE_TAGS_WHERE = `tb.ended_at IS NULL
  AND ((tb.pass_id = ? AND tb.user_id IS NULL)
    OR tb.user_id = (SELECT p.owner_user_id FROM passes p WHERE p.id = ? AND p.org_id = {org}))`;

export interface BadgeTagRow {
  id: string;
  tier: 'secure' | 'basic';
  boundAt: number;
  boundBy: { kind: 'user' | 'staff' | 'scanner'; id: string };
}

/** An existing link's tags: the bindings it accepted that are still active. */
const ACCEPTED_WHERE = `tb.ended_at IS NULL
  AND tb.id IN (SELECT binding_id FROM scan_staff_badge_tags WHERE badge_id = ?)`;

/**
 * The tag bindings a link of this pass takes in (the pass's and its owner's), or, given `badgeId`, the
 * ones that link accepted and that are still active.
 */
export async function badgeTags(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  passId: string,
  badgeId?: string,
): Promise<BadgeTagRow[]> {
  const rows = await all<{
    id: string;
    secure: number;
    bound_at: number;
    bound_by_type: 'user' | 'staff' | 'scanner';
    bound_by: string;
  }>(
    db,
    `SELECT tb.id, sy.assurance = 'secure' AS secure, tb.bound_at, tb.bound_by_type, tb.bound_by
     FROM tag_bindings tb JOIN nfc_tags nt ON nt.id = tb.tag_id
       JOIN nfc_tag_systems sy ON sy.id = nt.system
     WHERE nt.org_id = ? AND nt.mode = ? AND ${badgeId ? ACCEPTED_WHERE : BADGE_TAGS_WHERE.replace('{org}', '?')}
     ORDER BY tb.bound_at, tb.id LIMIT 50`,
    badgeId ? [orgId, mode, badgeId] : [orgId, mode, passId, passId, orgId],
  );
  return rows.map((r) => ({
    id: r.id,
    tier: r.secure ? 'secure' : 'basic',
    boundAt: r.bound_at,
    boundBy: { kind: r.bound_by_type, id: r.bound_by },
  }));
}

/** Grant check: the active bindings are exactly `accepted`, read inside the link's batch. */
export function badgeTagsAre(passId: string, accepted: readonly string[]): Check {
  const ids = [...new Set(accepted)];
  const from = `FROM tag_bindings tb JOIN nfc_tags nt ON nt.id = tb.tag_id
    WHERE nt.org_id = {org} AND nt.mode = {mode} AND ${BADGE_TAGS_WHERE}`;
  return tenantCheck(
    'stale',
    `(SELECT count(*) ${from}) = ?
     AND (SELECT count(*) ${from} AND tb.id IN (SELECT value FROM json_each(?))) = ?`,
    [passId, passId, ids.length, passId, passId, JSON.stringify(ids), ids.length],
  );
}
