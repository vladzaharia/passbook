import type { Mode } from '../../../shared/contracts/common.ts';
import { type Check, tenantMatch } from '../../platform/authority-checks.ts';
import { AuthorityError } from '../../platform/authority-error.ts';
import { all, first } from '../../platform/db.ts';
import { passVisibleSql } from './repo-pass-visible.ts';
import { staffUsableSql } from './staff-usable.ts';

/**
 * The badge commit's pass check: the pass is still F8-visible at the generations the read saw (status,
 * deleted, removed, quarantine, a pending transfer, the template and the connection). `passVisibleSql`
 * names org columns of its own (the template and connection joins), which `rawCheck` refuses, so this is
 * a hand-built `Check` pinned to the grant's tenant by `tenantMatch`, like `effectiveReleaseCheck`.
 */
export function badgePassVisibleCheck(
  passId: string,
  credentialGeneration: number,
  lifecycleGeneration: number,
): Check {
  return {
    reason: 'stale',
    ok: (b, scope) => {
      if (scope === 'platform')
        throw new AuthorityError('GRANT_SCOPE_OVERRIDE', 'A badge pass check needs a tenant.');
      const id = b.bind(passId);
      const tenant = tenantMatch('passes', 'p', scope, 'a');
      const visible = passVisibleSql('p', {
        credential: b.bind(credentialGeneration),
        lifecycle: b.bind(lifecycleGeneration),
      });
      return `EXISTS (SELECT 1 FROM passes p WHERE p.id = ${id} AND ${tenant} AND ${visible})`;
    },
  };
}

/** What a badge read needs of a pass: F8 visibility (D3), the generations to fence on, and pass.json for validity. */
export interface BadgePassFacts {
  id: string;
  /** `passVisibleSql`: live, not deleted, removed or quarantined, no pending transfer, template and connection usable. */
  visible: boolean;
  credentialGeneration: number;
  lifecycleGeneration: number;
  /** The pass.json of the pass's current version (expiry and `voided`); null when none is stored. */
  passJson: string | null;
  /** Set when the read was a print code: that print's status. */
  printStatus?: string;
}

interface Raw {
  id: string;
  visible: number;
  credential_generation: number;
  lifecycle_generation: number;
  pass_json: string | null;
  print_status?: string;
}

const FACTS = `p.id, p.credential_generation, p.lifecycle_generation,
  CASE WHEN ${passVisibleSql('p', { credential: 'p.credential_generation', lifecycle: 'p.lifecycle_generation' })}
    THEN 1 ELSE 0 END AS visible,
  (SELECT v.pass_json FROM pass_versions v WHERE v.pass_id = p.id AND v.version <= p.version
    ORDER BY v.version DESC LIMIT 1) AS pass_json`;

const toFacts = (r: Raw): BadgePassFacts => ({
  id: r.id,
  visible: r.visible === 1,
  credentialGeneration: r.credential_generation,
  lifecycleGeneration: r.lifecycle_generation,
  passJson: r.pass_json,
  ...(r.print_status === undefined ? {} : { printStatus: r.print_status }),
});

/** The pass whose current scan code this is (its stored spelling), in the org and mode only. */
export async function badgePassByScanCode(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scanCodeDigest: string,
): Promise<BadgePassFacts | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${FACTS} FROM passes p WHERE p.org_id = ? AND p.mode = ? AND p.scan_code = ?`,
    [orgId, mode, scanCodeDigest],
  );
  return row ? toFacts(row) : null;
}

/** The pass behind a print code (`print_code_hash`, keyed), with the print's status; an active print first. */
export async function badgePassByPrintRef(
  db: D1Database,
  orgId: string,
  mode: Mode,
  refs: readonly string[],
): Promise<BadgePassFacts | null> {
  if (refs.length === 0) return null;
  const row = await first<Raw>(
    db,
    `SELECT ${FACTS}, pr.status AS print_status FROM passes p JOIN pass_prints pr ON pr.pass_id = p.id
     WHERE p.org_id = ? AND p.mode = ? AND pr.org_id = p.org_id AND pr.mode = p.mode
       AND pr.print_code_hash IN (${refs.map(() => '?').join(',')})
     ORDER BY pr.status = 'active' DESC LIMIT 1`,
    [orgId, mode, ...refs],
  );
  return row ? toFacts(row) : null;
}

/** The pass behind a live QuadCode row (`refs` under every live key version); a print's row carries its status. */
export async function badgePassByQuadRef(
  db: D1Database,
  orgId: string,
  mode: Mode,
  refs: readonly string[],
  now: number,
): Promise<BadgePassFacts | null> {
  if (refs.length === 0) return null;
  const row = await first<Raw>(
    db,
    `SELECT ${FACTS}, CASE WHEN q.source = 'print' THEN pr.status END AS print_status
     FROM pass_quad_codes q JOIN passes p ON p.id = q.pass_id
     LEFT JOIN pass_prints pr ON pr.id = q.print_id
     WHERE q.org_id = ? AND q.mode = ? AND p.org_id = q.org_id AND p.mode = q.mode
       AND q.source <> 'guest' AND q.retired_at IS NULL
       AND NOT (q.source = 'pass' AND (
      EXISTS (SELECT 1 FROM pass_rolling rl WHERE rl.pass_id = q.pass_id)
      OR EXISTS (SELECT 1 FROM pass_quad_codes g WHERE g.pass_id = q.pass_id AND g.source = 'guest')))
       AND (q.expires_at IS NULL OR q.expires_at > ?) AND q.quad_ref IN (${refs.map(() => '?').join(',')}) LIMIT 1`,
    [orgId, mode, now, ...refs],
  );
  return row ? toFacts({ ...row, print_status: row.print_status ?? undefined }) : null;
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

/** An enabled staff member's epoch and personal PIN; null when absent from the org or disabled. */
export async function staffFacts(
  db: D1Database,
  orgId: string,
  staffId: string,
  mode: Mode,
): Promise<{ authEpoch: number; badgePinSetAt: number | null; hasPersonalPin: boolean } | null> {
  const row = await first<{ auth_epoch: number; badge_pin_set_at: number | null; has_pin: number }>(
    db,
    `SELECT auth_epoch, badge_pin_set_at, badge_pin_hash IS NOT NULL AS has_pin
     FROM scan_staff WHERE org_id = ? AND id = ? AND disabled_at IS NULL AND ${staffUsableSql(mode)}`,
    [orgId, staffId],
  );
  return row
    ? {
        authEpoch: row.auth_epoch,
        badgePinSetAt: row.badge_pin_set_at,
        hasPersonalPin: row.has_pin === 1,
      }
    : null;
}

/**
 * When an active binding got its current target (H1): `bound_at` cannot change (0128 trigger), a pass
 * binding is never re-pointed in place, and a re-point (assign, identity move, re-bind) is a new row.
 */
export async function bindingBoundAt(
  db: D1Database,
  orgId: string,
  mode: Mode,
  bindingId: string,
): Promise<number | null> {
  const row = await first<{ bound_at: number }>(
    db,
    `SELECT b.bound_at FROM tag_bindings b JOIN nfc_tags t ON t.id = b.tag_id
     WHERE b.id = ? AND b.ended_at IS NULL AND t.org_id = ? AND t.mode = ?`,
    [bindingId, orgId, mode],
  );
  return row?.bound_at ?? null;
}

/** Whether the link accepted this binding when it was made (BL7, 0451); the row is fixed for the link's life. */
export async function badgeTagAccepted(
  db: D1Database,
  badgeId: string,
  bindingId: string,
): Promise<boolean> {
  const row = await first<{ one: number }>(
    db,
    'SELECT 1 AS one FROM scan_staff_badge_tags WHERE badge_id = ? AND binding_id = ?',
    [badgeId, bindingId],
  );
  return row !== null;
}
