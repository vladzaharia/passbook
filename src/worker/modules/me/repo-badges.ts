import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { all } from '../../platform/db.ts';
import { orgTimeZoneOf } from '../scan/repo-org-clock.ts';
import { passVisibleSql } from '../scan/repo-pass-visible.ts';

export interface MyBadgeRow {
  badgeId: string;
  staffId: string;
  orgName: string;
  role: ScanRole;
  passId: string;
  pinSet: boolean;
  active: boolean;
  mode: 'live' | 'test';
  timeZone: string;
  onboarding: {
    next: 'claim' | 'pin' | 'wallet' | 'done';
    setupCodeExpiresAt: number | null;
    hasTag: boolean;
  };
}

/** The active badge links on passes the user owns, one row per link, newest first. */
export async function myBadgeRows(db: D1Database, userId: string): Promise<MyBadgeRow[]> {
  const rows = await all<{
    badge_id: string;
    staff_id: string;
    org_name: string;
    role: ScanRole;
    pass_id: string;
    pin_set: number;
    active: number;
    mode: 'live' | 'test';
    pending: number;
    code_expires_at: number | null;
    in_wallet: number;
    has_tag: number;
    org_tz: string | null;
  }>(
    db,
    `SELECT b.id AS badge_id, b.staff_id, o.name AS org_name, s.role, b.pass_id,
       s.badge_pin_hash IS NOT NULL AS pin_set,
       (s.disabled_at IS NULL AND o.status = 'active' AND ${passVisibleSql('p', {
         credential: 'p.credential_generation',
         lifecycle: 'p.lifecycle_generation',
       })}) AS active,
       b.mode,
       EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending') AS pending,
       CASE WHEN b.setup_code_hash IS NOT NULL AND s.badge_pin_hash IS NULL THEN b.setup_expires_at END AS code_expires_at,
       EXISTS (SELECT 1 FROM registrations r WHERE r.pass_id = p.id) AS in_wallet,
       EXISTS (SELECT 1 FROM scan_staff_badge_tags bt WHERE bt.badge_id = b.id) AS has_tag,
       (SELECT st.value FROM settings st WHERE st.scope = 'org:' || b.org_id AND st.key = 'org.timeZone') AS org_tz
     FROM scan_staff_badges b
     JOIN passes p ON p.id = b.pass_id AND p.org_id = b.org_id
     JOIN scan_staff s ON s.id = b.staff_id AND s.org_id = b.org_id
     JOIN orgs o ON o.id = b.org_id
     WHERE p.owner_user_id = ? AND b.ended_at IS NULL AND b.mode = p.mode
     ORDER BY b.created_at DESC, b.id DESC
     LIMIT 50`,
    [userId],
  );
  return rows.map((r) => ({
    mode: r.mode,
    timeZone: orgTimeZoneOf(
      r.org_tz === null ? undefined : ({ results: [{ value: r.org_tz }] } as unknown as D1Result),
    ),
    onboarding: {
      // The first unmet step. A staged attach counts as not claimed.
      next:
        r.pending === 1
          ? 'claim'
          : r.pin_set === 0
            ? 'pin'
            : r.in_wallet === 0 && r.has_tag === 0
              ? 'wallet'
              : 'done',
      setupCodeExpiresAt: r.code_expires_at,
      hasTag: r.has_tag === 1,
    },
    badgeId: r.badge_id,
    staffId: r.staff_id,
    orgName: r.org_name,
    role: r.role,
    passId: r.pass_id,
    pinSet: r.pin_set === 1,
    active: r.active === 1,
  }));
}
