import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first } from '../../platform/db.ts';

/** What a badge read needs of a pass to tell an active pass from an inert one (D3). */
export interface BadgePassFacts {
  id: string;
  status: string;
  deletedAt: number | null;
  removedAt: number | null;
  quarantined: boolean;
  transferPending: boolean;
  /** The pass.json of the pass's current version (expiry and `voided`); null when none is stored. */
  passJson: string | null;
  /** Set when the read was a print code: that print's status. */
  printStatus?: string;
}

interface Raw {
  id: string;
  status: string;
  deleted_at: number | null;
  removed_at: number | null;
  test_data_quarantined: number;
  transfer_pending: number;
  pass_json: string | null;
  print_status?: string;
}

const FACTS = `p.id, p.status, p.deleted_at, p.removed_at, p.test_data_quarantined,
  EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id = p.id AND x.state = 'pending')
    AS transfer_pending,
  (SELECT v.pass_json FROM pass_versions v WHERE v.pass_id = p.id AND v.version <= p.version
    ORDER BY v.version DESC LIMIT 1) AS pass_json`;

const toFacts = (r: Raw): BadgePassFacts => ({
  id: r.id,
  status: r.status,
  deletedAt: r.deleted_at,
  removedAt: r.removed_at,
  quarantined: r.test_data_quarantined === 1,
  transferPending: r.transfer_pending === 1,
  passJson: r.pass_json,
  ...(r.print_status === undefined ? {} : { printStatus: r.print_status }),
});

/** The pass whose current scan code this is, in the org and mode only. */
export async function badgePassByScanCode(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scanCode: string,
): Promise<BadgePassFacts | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${FACTS} FROM passes p WHERE p.org_id = ? AND p.mode = ? AND p.scan_code = ?`,
    [orgId, mode, scanCode],
  );
  return row ? toFacts(row) : null;
}

/** The pass behind a print code (`print_code_hash`, keyed), with the print's status; an active print first. */
export async function badgePassByPrintRef(
  db: D1Database,
  orgId: string,
  mode: Mode,
  ref: string,
): Promise<BadgePassFacts | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${FACTS}, pr.status AS print_status FROM passes p JOIN pass_prints pr ON pr.pass_id = p.id
     WHERE p.org_id = ? AND p.mode = ? AND pr.org_id = p.org_id AND pr.mode = p.mode AND pr.print_code_hash = ?
     ORDER BY pr.status = 'active' DESC LIMIT 1`,
    [orgId, mode, ref],
  );
  return row ? toFacts(row) : null;
}

/** A pass by id, in the org and mode only. */
export async function badgePassById(
  db: D1Database,
  orgId: string,
  mode: Mode,
  passId: string,
): Promise<BadgePassFacts | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${FACTS} FROM passes p WHERE p.org_id = ? AND p.mode = ? AND p.id = ?`,
    [orgId, mode, passId],
  );
  return row ? toFacts(row) : null;
}

/**
 * Passes a person-bound tag reaches that carry an active badge link: the bound user's undeleted passes
 * in the org and mode. At most two ids, enough to tell one from many.
 */
export async function linkedPassesOfUser(
  db: D1Database,
  orgId: string,
  mode: Mode,
  userId: string,
): Promise<string[]> {
  const rows = await all<{ pass_id: string }>(
    db,
    `SELECT b.pass_id FROM scan_staff_badges b JOIN passes p ON p.id = b.pass_id
     WHERE b.org_id = ? AND b.mode = ? AND b.ended_at IS NULL
       AND p.org_id = b.org_id AND p.mode = b.mode AND p.owner_user_id = ? AND p.deleted_at IS NULL
     ORDER BY b.created_at, b.id LIMIT 2`,
    [orgId, mode, userId],
  );
  return rows.map((r) => r.pass_id);
}

/** The staff member is in the org and not disabled. */
export async function staffEnabled(
  db: D1Database,
  orgId: string,
  staffId: string,
): Promise<boolean> {
  const row = await first<{ hit: number }>(
    db,
    'SELECT 1 AS hit FROM scan_staff WHERE org_id = ? AND id = ? AND disabled_at IS NULL',
    [orgId, staffId],
  );
  return row?.hit === 1;
}
