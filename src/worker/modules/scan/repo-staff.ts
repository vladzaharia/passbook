import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ScanCameraSetting } from '../../../shared/contracts/scan-base.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { coalesceTo, maxNow, type SetValue } from '../../platform/authority-expr.ts';
import { stmt } from '../../platform/db.ts';
import { withinLimit } from '../../platform/entitlements.ts';
import { RACE_APPROVAL_READ, RACE_STAFF_PIN_ROTATE } from './race-tags.ts';
import { CLEAR_STAFF_BINDING } from './staff-binding-clear.ts';
import { type StaffScope, staffUsableSql } from './staff-usable.ts';

type Db = D1Database;

export interface ScanStaffRow {
  id: string;
  orgId: string;
  name: string;
  role: ScanRole;
  pinHash: string;
  pinSetAt: number;
  /** A shared PIN was seen: the person has not taken the new PIN the server set yet. */
  pinResetRequired: boolean;
  disabledAt: number | null;
  updatedAt: number;
  /** The person may use identify mode on a device that does not allow it for everyone. */
  identify: boolean;
  /** The PassBook person linked to this staff row, or null while unlinked. */
  userId: string | null;
  /** The camera this person starts with; null follows the device. */
  cameraDefault: ScanCameraSetting | null;
  /** Trigger-owned; read in the same row as the PIN hash and role (non-enumerable). */
  authEpoch: number;
  /** Trigger input: a badge unlink or forced sign-out moves it (non-enumerable). */
  authBump?: number;
}

export interface StaffRaw {
  id: string;
  org_id: string;
  name: string;
  role: ScanRole;
  pin_hash: string;
  pin_set_at: number;
  pin_reset_required: number;
  disabled_at: number | null;
  updated_at: number;
  identify: number;
  user_id: string | null;
  camera_default?: ScanCameraSetting | null;
  auth_epoch: number;
  auth_bump?: number;
}

export const toStaff = (r: StaffRaw): ScanStaffRow =>
  Object.defineProperties(
    {
      id: r.id,
      orgId: r.org_id,
      name: r.name,
      role: r.role,
      pinHash: r.pin_hash,
      pinSetAt: r.pin_set_at,
      pinResetRequired: r.pin_reset_required === 1,
      updatedAt: r.updated_at,
      disabledAt: r.disabled_at,
      identify: r.identify === 1,
      userId: r.user_id ?? null,
      cameraDefault: r.camera_default ?? null,
    } satisfies Omit<ScanStaffRow, 'authEpoch' | 'authBump'>,
    {
      authEpoch: { value: r.auth_epoch, enumerable: false },
      authBump: { value: r.auth_bump ?? 0, enumerable: false },
    },
  ) as ScanStaffRow;

export const COLUMNS =
  'id, org_id, name, role, pin_hash, pin_set_at, pin_reset_required, disabled_at, updated_at, identify, user_id, camera_default, auth_epoch, auth_bump';

/** A staff row for an authority read: a practice row is the same as an unknown one outside Test. */
export const staffStatement = (
  db: Db,
  orgId: string,
  id: string,
  mode: Mode,
  tag = '',
): D1PreparedStatement =>
  stmt(
    db,
    `${tag}SELECT ${COLUMNS} FROM scan_staff WHERE id = ? AND org_id = ? AND ${staffUsableSql(mode)}`,
    [id, orgId],
  );

/** A staff row for admin reads and display, practice rows included; never a source of authority. */
export const adminStaffStatement = (db: Db, orgId: string, id: string): D1PreparedStatement =>
  stmt(db, `SELECT ${COLUMNS} FROM scan_staff WHERE id = ? AND org_id = ?`, [id, orgId]);

/**
 * The active managers of an org, for a PIN that names none: a PIN is matched against these. A person
 * who has not taken the new PIN the server set is left out: their PIN is a plain miss.
 */
export const managerRosterStatement = (
  db: Db,
  orgId: string,
  mode: StaffScope,
  deskOk = false,
): D1PreparedStatement =>
  stmt(
    db,
    `SELECT ${COLUMNS} FROM scan_staff WHERE org_id = ? AND role IN ('manager'${deskOk ? ",'desk'" : ''}) AND disabled_at IS NULL
       AND pin_reset_required = 0 AND ${staffUsableSql(mode)}
     ORDER BY id`,
    [orgId],
  );

/**
 * Who a PIN alone can be: the one active person with its tag, and everyone whose tag is not set yet
 * (those from before tags, until their next sign-in), so a PIN shared with one of them is still seen.
 */
export const pinOnlyCandidatesStatement = (
  db: Db,
  orgId: string,
  tag: string,
  mode: StaffScope,
): D1PreparedStatement =>
  stmt(
    db,
    `SELECT ${COLUMNS}, pin_tag = ? AS tag_hit FROM scan_staff
     WHERE org_id = ? AND disabled_at IS NULL AND ${staffUsableSql(mode)} AND (pin_tag = ? OR pin_tag IS NULL) ORDER BY id`,
    [tag, orgId, tag],
  );

/** Everyone ever added, disabled included: a new PIN must not equal one that re-enabling would bring back. */
export const fullRosterStatement = (db: Db, orgId: string): D1PreparedStatement =>
  stmt(db, `SELECT ${COLUMNS} FROM scan_staff WHERE org_id = ? ORDER BY id`, [orgId]);

/** The named person, or every active manager when the PIN names none; one who must take a new PIN is no one. */
export const approverStatement = (
  db: Db,
  orgId: string,
  staffId: string | undefined,
  mode: StaffScope,
  deskOk = false,
) =>
  staffId
    ? stmt(
        db,
        `${RACE_APPROVAL_READ} SELECT ${COLUMNS} FROM scan_staff WHERE id = ? AND org_id = ? AND pin_reset_required = 0 AND ${staffUsableSql(mode)}`,
        [staffId, orgId],
      )
    : managerRosterStatement(db, orgId, mode, deskOk);

/** The approvers a request reads: with `alone` the whole roster (never the named person), else as named. */
export const approverForRequest = (
  db: Db,
  orgId: string,
  approval: { staffId?: string | undefined; alone?: boolean | undefined },
  mode: Mode,
  deskOk: boolean,
) => approverStatement(db, orgId, approval.alone ? undefined : approval.staffId, mode, deskOk);

/** Scoped to the org: another org's staff id is the same as an unknown one. */
export async function getStaff(
  db: Db,
  orgId: string,
  id: string,
  mode: Mode,
): Promise<ScanStaffRow | null> {
  const row = await staffStatement(db, orgId, id, mode).first<StaffRaw>();
  return row ? toStaff(row) : null;
}

/** Admin and display reads, practice rows included; never a source of authority. */
export async function getStaffAdmin(
  db: Db,
  orgId: string,
  id: string,
): Promise<ScanStaffRow | null> {
  const row = await adminStaffStatement(db, orgId, id).first<StaffRaw>();
  return row ? toStaff(row) : null;
}

export interface NewStaff {
  id: string;
  name: string;
  role: ScanRole;
  pinHash: string;
  pinTag: string;
  /** The MAC root the hash was made under. */
  pinMacVersion: number;
  cameraDefault?: ScanCameraSetting | null | undefined;
  identify?: boolean | undefined;
  createdBy: string | null;
  now: number;
  /** A learner's rehearsal account: Test only, one per learner and org. */
  practice?: boolean | undefined;
}

/** An account not disabled takes a slot of the `scanning.staff` limit; disabling one frees it. */
export const staffSlot = (adding = 1): Check =>
  withinLimit(
    'scanning.staff',
    `SELECT COUNT(*) FROM scan_staff st WHERE st.org_id = {org} AND st.disabled_at IS NULL AND st.practice = 0`,
    [],
    adding,
  );

/** org_id comes from the grant row. */
export const addStaffInsert = (g: Grant, row: NewStaff): GrantedStatement =>
  g.insertSelect(
    'scan_staff',
    [
      ...(row.practice ? ['practice'] : []),
      'id',
      'name',
      'role',
      'pin_hash',
      'pin_tag',
      'pin_mac_version',
      'pin_set_at',
      'camera_default',
      'identify',
      'created_by',
      'created_at',
      'updated_at',
    ],
    [
      ...(row.practice ? [1] : []),
      row.id,
      row.name,
      row.role,
      row.pinHash,
      row.pinTag,
      row.pinMacVersion,
      row.now,
      row.cameraDefault ?? null,
      row.identify ? 1 : 0,
      row.createdBy,
      row.now,
      row.now,
    ],
  );

/** Only the fields the edit names move; disabling keeps the first disable time. */
export function addStaffUpdate(
  g: Grant,
  id: string,
  input: {
    name?: string | undefined;
    role?: ScanRole | undefined;
    disabled?: boolean | undefined;
    cameraDefault?: ScanCameraSetting | null | undefined;
    identify?: boolean | undefined;
  },
  now: number,
): GrantedStatement {
  const set: Record<string, SetValue> = { updated_at: maxNow(now) };
  if (input.name !== undefined) set.name = input.name;
  if (input.role !== undefined) set.role = input.role;
  if (input.cameraDefault !== undefined) set.camera_default = input.cameraDefault;
  if (input.identify !== undefined) set.identify = input.identify ? 1 : 0;
  if (input.disabled === true) {
    set.disabled_at = coalesceTo(now);
    // A revoked person holds no link: re-enabling must not collide with a link made since.
    set.user_id = null;
  }
  if (input.disabled === false) set.disabled_at = null;
  return g.update('scan_staff', { set, where: { id }, require: 'one' });
}

export const addStaffPinRotate = (
  g: Grant,
  id: string,
  pinHash: string,
  pinTag: string,
  pinMacVersion: number,
  now: number,
): GrantedStatement =>
  g.update('scan_staff', {
    tag: RACE_STAFF_PIN_ROTATE,
    set: {
      pin_hash: pinHash,
      pin_tag: pinTag,
      pin_reset_required: 0,
      pin_mac_version: pinMacVersion,
      pin_set_at: now,
      updated_at: maxNow(now),
    },
    where: { id },
    require: 'one',
  });

/** A staff account spans modes, so disabling or rotating ends every same-org binding in the batch. */
export const addUnbindStaffEverywhere = (g: Grant, id: string, now: number): GrantedStatement =>
  g.update('scanners', {
    set: {
      ...CLEAR_STAFF_BINDING,
      updated_at: maxNow(now),
    },
    where: { staff_id: id },
  });

export interface StaffBase {
  id: string;
  orgId: string;
  name: string;
  role: ScanRole;
  pinSetAt: number;
  pinResetRequired: boolean;
  disabledAt: number | null;
  cameraDefault?: ScanCameraSetting;
  identify: boolean;
}

/** Stored camera defaults and identify flags by staff id: the activity read is at SQLite's column limit, so this runs on the zones trip. */
export async function readStaffFlags(
  db: Db,
  orgId: string,
): Promise<Map<string, { cameraDefault: ScanCameraSetting | null; identify: boolean }>> {
  const { results } = await stmt(
    db,
    'SELECT id, camera_default, identify FROM scan_staff WHERE org_id = ? AND (camera_default IS NOT NULL OR identify = 1)',
    [orgId],
  ).all<{ id: string; camera_default: ScanCameraSetting | null; identify: number }>();
  return new Map(
    results.map((r) => [r.id, { cameraDefault: r.camera_default, identify: !!r.identify }]),
  );
}

/** The account itself, with no activity: what a mutation answers when the activity read is unavailable. */
export async function getStaffBase(db: Db, orgId: string, id: string): Promise<StaffBase | null> {
  const r = await stmt(
    db,
    'SELECT id, org_id, name, role, pin_set_at, pin_reset_required, disabled_at, camera_default, identify FROM scan_staff WHERE id = ? AND org_id = ?',
    [id, orgId],
  ).first<{
    id: string;
    org_id: string;
    name: string;
    role: ScanRole;
    pin_set_at: number;
    pin_reset_required: number;
    disabled_at: number | null;
    camera_default: ScanCameraSetting | null;
    identify: number;
  }>();
  return r
    ? {
        id: r.id,
        orgId: r.org_id,
        name: r.name,
        role: r.role,
        pinSetAt: r.pin_set_at,
        pinResetRequired: r.pin_reset_required === 1,
        disabledAt: r.disabled_at,
        identify: r.identify === 1,
        ...(r.camera_default ? { cameraDefault: r.camera_default } : {}),
      }
    : null;
}

/** No other active approver of the same roles exists at commit: a colleague added since the read voids it. */
export const onlyApproverCheck = (
  orgId: string,
  approverId: string,
  mode: Mode,
  deskOk: boolean,
): Check => ({
  reason: 'staff',
  ok: (b) => `NOT EXISTS (SELECT 1 FROM scan_staff o WHERE o.org_id = ${b.bind(orgId)}
    AND o.id != ${b.bind(approverId)} AND o.role IN ('manager'${deskOk ? ",'desk'" : ''})
    AND ${staffUsableSql(mode, 'o')} AND o.disabled_at IS NULL AND o.pin_reset_required = 0)`,
});
