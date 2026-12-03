import { makeOrg, makeScanStaff, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { grantedBatch } from '../../platform/authority.ts';
import { all, first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { adminGrant, type ScanPurpose } from './repo-admin-grant.ts';
import {
  addStaffBadgeEnd,
  addStaffBadgeLink,
  addStaffBadgesEndOfStaff,
  addStaffBadgeTag,
  type BadgeEndCause,
  classifyBadgeLinkError,
} from './repo-staff-badges.ts';
import { grantScanMembership, type ScanKit, setupScanKit } from './test-kit.ts';

const SCAN = { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' as const }] };

/** A scan kit, a second org with its own staff and pass, and the small helpers the badge tests share. */
export async function badgeKit() {
  const kit: ScanKit = await setupScanKit();
  const db = kit.env.DB;
  const templateId = await kit.scanTemplate('Badge template', SCAN);
  const foreignOrg = await makeOrg(kit.fx);
  const foreignTemplate = await kit.scanTemplate('Foreign badge template', SCAN, {
    orgId: foreignOrg.id,
  });

  const pass = (options: { mode?: 'live' | 'test'; holderEmail?: string } = {}) =>
    kit.scanPass(templateId, {}, options);
  const foreignPass = (mode: 'live' | 'test' = 'live') =>
    kit.scanPass(foreignTemplate, {}, { orgId: foreignOrg.id, mode });
  const foreignStaff = () => makeScanStaff(kit.fx, { orgId: foreignOrg.id, role: 'desk' });

  const admin = await makeUser(kit.fx);
  await grantScanMembership(kit.fx, kit.org.id, admin.id);
  const made = await makeSession(kit.fx, { userId: admin.id, roles: ['admin', 'user'] });
  const resolved = await createSessionStore(kit.env, kit.clock).resolve(made.cookieValue);
  if (resolved?.kind !== 'session') throw new Error('Missing session.');

  const authorityIn = (mode: 'live' | 'test') =>
    tenantAuthorityOf(kit.ctx, { ...resolved, mode }, kit.org.id, 'scanning:manage');

  /** A scan admin grant over the link table, in the given mode, the way BL7 holds one. */
  const grantIn = async (
    mode: 'live' | 'test' = 'live',
    purpose: ScanPurpose = 'org_mode.scan.badge.link',
  ) =>
    adminGrant(
      kit.ctx,
      purpose,
      admin.id,
      await authorityIn(mode),
      kit.org.id,
      [],
      undefined,
      undefined,
      ['scan_staff_badges', 'scan_staff_badge_tags'],
    );

  /**
   * Links through a real grant, accepting the binding ids in `accept`; a link filed under another org
   * goes in raw, to reach the trigger.
   */
  const link = async (
    staffId: string,
    passId: string,
    options: { orgId?: string; mode?: 'live' | 'test'; id?: string; accept?: string[] } = {},
  ) => {
    const id = options.id ?? kit.fx.ids.id();
    const now = kit.clock.now();
    try {
      if (options.orgId && options.orgId !== kit.org.id)
        await run(
          db,
          `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?)`,
          [id, options.orgId, staffId, passId, options.mode ?? 'live', now],
        );
      else {
        const g = await grantIn(options.mode ?? 'live');
        addStaffBadgeLink(g, { id, staffId, passId, createdByUserId: null, now });
        for (const bindingId of options.accept ?? [])
          addStaffBadgeTag(g, { badgeId: id, bindingId, now });
        await grantedBatch(db, [g]);
      }
      return { ok: true as const };
    } catch (error) {
      const refusal = classifyBadgeLinkError(error);
      if (refusal) return { ok: false as const, refusal };
      throw error;
    }
  };

  /** Ends one link through a grant; false when it was not active. */
  const end = async (
    id: string,
    cause: BadgeEndCause,
    now: number,
    mode: 'live' | 'test' = 'live',
  ) => {
    const g = await grantIn(mode, 'org_mode.scan.badge.unlink');
    addStaffBadgeEnd(g, { id, cause, now });
    const [results] = await grantedBatch(db, [g]);
    return (results?.[0]?.results.length ?? 0) > 0;
  };

  /** Ends every active link of one person through a grant; returns how many ended. */
  const endAll = async (staffId: string, cause: BadgeEndCause, now: number) => {
    const g = await grantIn('live', 'org_mode.scan.badge.unlink');
    addStaffBadgesEndOfStaff(g, { staffId, cause, now });
    const [results] = await grantedBatch(db, [g]);
    return results?.[0]?.results.length ?? 0;
  };

  /** `auth_epoch` and `auth_bump` of one staff member. */
  const marks = async (staffId: string) => {
    const row = await first<{ auth_epoch: number; auth_bump: number }>(
      db,
      'SELECT auth_epoch, auth_bump FROM scan_staff WHERE id = ?',
      [staffId],
    );
    if (!row) throw new Error(`No staff ${staffId}`);
    return { epoch: row.auth_epoch, bump: row.auth_bump };
  };
  const epoch = async (staffId: string) => (await marks(staffId)).epoch;

  const badgeRows = (where = '1 = 1', params: (string | number)[] = []) =>
    all<{
      id: string;
      staff_id: string;
      pass_id: string;
      ended_at: number | null;
      end_cause: string | null;
      created_at: number;
    }>(
      db,
      `SELECT id, staff_id, pass_id, ended_at, end_cause, created_at FROM scan_staff_badges WHERE ${where} ORDER BY id`,
      params,
    );
  const countOf = async (table: string, where = '1 = 1', params: (string | number)[] = []) =>
    (await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params))
      ?.n ?? 0;

  return {
    kit,
    db,
    templateId,
    foreignOrg,
    pass,
    foreignPass,
    foreignStaff,
    link,
    end,
    endAll,
    grantIn,
    authorityIn,
    adminId: admin.id,
    marks,
    epoch,
    badgeRows,
    countOf,
  };
}

export type BadgeKit = Awaited<ReturnType<typeof badgeKit>>;
