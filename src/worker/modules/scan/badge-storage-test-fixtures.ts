import { makeOrg, makeScanStaff } from '../../../../test/helpers/index.ts';
import { all, first } from '../../platform/db.ts';
import { linkStaffBadge } from './repo-staff-badges.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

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

  const link = (
    staffId: string,
    passId: string,
    options: { orgId?: string; mode?: 'live' | 'test'; id?: string } = {},
  ) =>
    linkStaffBadge(db, options.orgId ?? kit.org.id, {
      id: options.id ?? kit.fx.ids.id(),
      staffId,
      passId,
      mode: options.mode ?? 'live',
      createdByUserId: null,
      now: kit.clock.now(),
    });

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
    marks,
    epoch,
    badgeRows,
    countOf,
  };
}

export type BadgeKit = Awaited<ReturnType<typeof badgeKit>>;
