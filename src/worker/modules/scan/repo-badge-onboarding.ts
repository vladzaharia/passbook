import type { Mode } from '../../../shared/contracts/common.ts';
import { all, placeholders } from '../../platform/db.ts';
import { afterCursorSql, type StaffPage, staffNameMatch } from './repo-staff-page.ts';

/** What the derived onboarding state is worked out from, one row per active link. Nothing here is stored for it. */
export interface BadgeFacts {
  badgeId: string;
  staffId: string;
  claimed: boolean;
  pinSetAt: number | null;
  hasCode: boolean;
  setupExpiresAt: number | null;
  devices: number;
  takeovers: number;
  google: boolean;
  firstSignInAt: number | null;
}

interface FactsRaw {
  id: string;
  staff_id: string;
  claimed: number;
  pin_set_at: number | null;
  setup_code_hash: string | null;
  setup_expires_at: number | null;
  devices: number;
  takeovers: number;
  google: number;
  first_sign_in: number | null;
}

/**
 * The active links among `badgeIds` in this org and mode, with the sources the state is derived from:
 * the pass's owner and transfers, Apple registrations, the Google save, the first `badge_sign_in` event.
 * A link of another org or mode is not returned, whatever id is asked for.
 */
export async function badgeFacts(
  db: D1Database,
  orgId: string,
  mode: Mode,
  badgeIds: readonly string[],
): Promise<BadgeFacts[]> {
  if (badgeIds.length === 0) return [];
  const rows = await all<FactsRaw>(
    db,
    `${FACTS_SQL} AND b.id IN (${placeholders(badgeIds.length)})`,
    [orgId, mode, ...badgeIds],
  );
  return rows.map(toFacts);
}

/**
 * `pg`: the staff list page's own people, in the roster's order, cursor and limit + 1, so the list's badge
 * reads stay on its page. Mirrors `readStaffActivity`'s `scan_staff` read.
 */
function pageStaff(orgId: string, page: StaffPage) {
  const name = staffNameMatch(page.q);
  const cursor = afterCursorSql(page.cursor);
  return {
    sql: `WITH pg AS (SELECT st.id FROM scan_staff st
       WHERE st.org_id = ?${page.staffId === undefined ? '' : ' AND st.id = ?'} AND ${name.sql} ${cursor.sql}
       ORDER BY st.disabled_at IS NOT NULL, st.name COLLATE NOCASE, st.id LIMIT ?) `,
    params: [
      orgId,
      ...(page.staffId === undefined ? [] : [page.staffId]),
      ...name.params,
      ...cursor.params,
      page.limit + 1,
    ],
  };
}

/** The active links' facts of the staff list page's people in the org and mode, in one statement. */
export async function activeBadgeFactsOfPage(
  db: D1Database,
  orgId: string,
  mode: Mode,
  page: StaffPage,
): Promise<BadgeFacts[]> {
  const pg = pageStaff(orgId, page);
  return (
    await all<FactsRaw>(db, `${pg.sql}${FACTS_SQL} AND b.staff_id IN (SELECT id FROM pg)`, [
      ...pg.params,
      orgId,
      mode,
    ])
  ).map(toFacts);
}

const FACTS_SQL = `SELECT b.id, b.staff_id,
       (p.owner_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
          WHERE t.pass_id = p.id AND t.state = 'pending')) AS claimed,
       CASE WHEN b.mode = 'live' THEN s.badge_pin_set_at END AS pin_set_at, b.setup_code_hash, b.setup_expires_at,
       (SELECT count(*) FROM registrations r
          WHERE r.pass_id = p.id AND r.credential_generation = p.credential_generation) AS devices,
       (SELECT count(*) FROM pass_credential_transfers t
          WHERE t.pass_id = p.id AND t.state = 'completed') AS takeovers,
       EXISTS (SELECT 1 FROM pass_events e WHERE e.pass_id = p.id AND e.mode = p.mode
          AND e.kind = 'wallet.saved' AND json_extract(e.data, '$.provider') = 'google'
          AND e.at > COALESCE((SELECT max(x.at) FROM pass_events x WHERE x.pass_id = p.id
            AND x.kind = 'wallet.removed' AND json_extract(x.data, '$.provider') = 'google'), -1)) AS google,
       (SELECT min(e.at) FROM pass_events e WHERE e.pass_id = p.id AND e.org_id = b.org_id
          AND e.mode = b.mode AND e.kind = 'badge_sign_in'
            AND json_extract(e.data, '$.badgeId') = b.id) AS first_sign_in
     FROM scan_staff_badges b
     JOIN passes p ON p.id = b.pass_id AND p.org_id = b.org_id AND p.mode = b.mode
     JOIN scan_staff s ON s.id = b.staff_id AND s.org_id = b.org_id
     WHERE b.org_id = ? AND b.mode = ? AND b.ended_at IS NULL`;

const toFacts = (r: FactsRaw): BadgeFacts => ({
  badgeId: r.id,
  staffId: r.staff_id,
  claimed: r.claimed === 1,
  pinSetAt: r.pin_set_at,
  hasCode: r.setup_code_hash !== null,
  setupExpiresAt: r.setup_code_hash ? r.setup_expires_at : null,
  devices: r.devices,
  takeovers: r.takeovers,
  google: r.google === 1,
  firstSignInAt: r.first_sign_in,
});

/** A link, invite, "Not me", dismiss or PIN-reset audit row; resets name the person, the rest a link. */
export interface BadgeAuditRow {
  action: string;
  badgeId: string | null;
  staffId: string;
  at: number;
}

const BY_BADGE = [
  'scan_staff.badge_link',
  'scan_staff.badge_invite',
  'scan_staff.badge_pin_not_me',
  'scan_staff.badge_review_dismiss',
];

/** Audit rows of these links and of their people's PIN resets. Org-scoped, ids only. */
export function badgeAuditRows(
  db: D1Database,
  orgId: string,
  badgeIds: readonly string[],
  staffIds: readonly string[],
): Promise<BadgeAuditRow[]> {
  return all<BadgeAuditRow>(
    db,
    `SELECT action, json_extract(detail, '$.badgeId') AS badgeId, target_id AS staffId, at
     FROM audit_log
     WHERE org_id = ? AND target_type = 'scan_staff' AND (
       (action IN (${placeholders(BY_BADGE.length)})
         AND json_extract(detail, '$.badgeId') IN (${placeholders(badgeIds.length)}))
       OR (action = 'scan_staff.badge_pin_reset' AND target_id IN (${placeholders(staffIds.length)})))`,
    [orgId, ...BY_BADGE, ...badgeIds, ...staffIds],
  );
}

/**
 * The link, invite, "Not me", dismiss and PIN-reset audit rows of the staff list page's people and of
 * their active links in this mode, in one statement.
 */
export function badgeAuditRowsOfPage(
  db: D1Database,
  orgId: string,
  mode: Mode,
  page: StaffPage,
): Promise<BadgeAuditRow[]> {
  const pg = pageStaff(orgId, page);
  return all<BadgeAuditRow>(
    db,
    `${pg.sql}SELECT action, json_extract(detail, '$.badgeId') AS badgeId, target_id AS staffId, at
     FROM audit_log
     WHERE org_id = ? AND target_type = 'scan_staff' AND (
       (action IN (${placeholders(BY_BADGE.length)}) AND json_extract(detail, '$.badgeId') IN (
         SELECT b.id FROM scan_staff_badges b WHERE b.org_id = ? AND b.mode = ? AND b.ended_at IS NULL
           AND b.staff_id IN (SELECT id FROM pg)))
       OR (action = 'scan_staff.badge_pin_reset' AND target_id IN (SELECT id FROM pg)))`,
    [...pg.params, orgId, ...BY_BADGE, orgId, mode],
  );
}

/** Active link ids per person in the org and mode, for the staff list. */
export function activeBadgesOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  staffIds: readonly string[],
): Promise<{ id: string; staffId: string }[]> {
  return all<{ id: string; staffId: string }>(
    db,
    `SELECT id, staff_id AS staffId FROM scan_staff_badges
     WHERE org_id = ? AND mode = ? AND ended_at IS NULL AND staff_id IN (${placeholders(staffIds.length)})`,
    [orgId, mode, ...staffIds],
  );
}
