import type { Mode } from '../../../shared/contracts/common.ts';
import { SESSION_DEVICE_CAP } from '../../../shared/contracts/scan-access.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { StoredEffectiveSurface, StoredSurface } from '../../../shared/scan-surfaces.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { all, first } from '../../platform/db.ts';
import { RACE_DEVICE_CAPABILITIES } from './race-tags.ts';

export interface ScanningDeviceRow {
  scanner_id: string;
  session_id: string;
  org_id: string;
  mode: 'live' | 'test';
  name: string;
  kind: 'device' | 'terminal' | 'display';
  device_role: 'scan' | 'customer' | 'monitor' | 'kiosk';
  surface: StoredSurface;
  effective_surface: StoredEffectiveSurface;
  overrides: string;
  input_mode: 'auto' | 'touch' | 'keys';
  /** A Staff device's `NfcReaderSettings` JSON; null: the role default. */
  nfc_reader: string | null;
  reader_epoch: number;
  /** A kiosk's last reported reader (`scan_kiosk_status.nfc_reader`); null for any other device. */
  kiosk_reader: string | null;
  capabilities: string | null;
  reported_at: number | null;
  admin_user_id: string | null;
  admin_name: string | null;
  token_hash: string | null;
  last_seen_at: number | null;
  revoked_at: number | null;
  settings: string;
  updated_at: number;
  device_key: string | null;
  ownership: 'shared' | 'personal';
  personal_staff_id: string | null;
  sign_in_ceiling: 'door' | 'desk' | 'manager';
  alerts: 'ring' | 'badge' | 'off' | null;
  /** A JSON array of zone ids; null: every zone. */
  coverage: string | null;
  /** The scanner's configuration epoch at the read: an edit that commits after it must see it unchanged. */
  scanner_epoch: number;
}
export const SELECT = `SELECT d.*,s.name,s.kind,s.device_role,s.token_hash,s.last_seen_at,s.revoked_at,s.settings,s.updated_at,
  s.ownership,s.personal_staff_id,s.sign_in_ceiling,s.alerts,s.coverage,s.config_epoch AS scanner_epoch,k.nfc_reader AS kiosk_reader,
  COALESCE(u.name,'Administrator') AS admin_name FROM scanning_devices d
  JOIN scanning_sessions p ON p.id=d.session_id AND p.org_id=d.org_id AND p.mode=d.mode
  JOIN scanners s ON s.id=d.scanner_id AND s.org_id=d.org_id AND s.mode=d.mode
  LEFT JOIN users u ON u.id=d.admin_user_id
  LEFT JOIN scan_kiosk_status k ON k.scanner_id=d.scanner_id AND k.org_id=d.org_id AND k.mode=d.mode AND s.device_role='kiosk'`;
export const scanningDeviceRows = (db: D1Database, orgId: string, sessionId: string) =>
  all<ScanningDeviceRow>(
    db,
    `${SELECT} WHERE d.org_id=? AND d.session_id=? ORDER BY s.created_at,d.scanner_id`,
    [orgId, sessionId],
  );
export const scanningDeviceRow = (db: D1Database, orgId: string, scannerId: string) =>
  first<ScanningDeviceRow>(db, `${SELECT} WHERE d.org_id=? AND d.scanner_id=?`, [orgId, scannerId]);
export const adminScanningDevice = (
  db: D1Database,
  orgId: string,
  sessionId: string,
  userId: string,
  deviceKey: string,
) =>
  first<ScanningDeviceRow>(
    db,
    `${SELECT} WHERE d.org_id=? AND d.session_id=? AND d.admin_user_id=? AND d.device_key=? AND s.revoked_at IS NULL`,
    [orgId, sessionId, userId, deviceKey],
  );
/** The device's reader epoch; 0 when it has no row. */
export const readerEpochOf = async (db: D1Database, orgId: string, scannerId: string) =>
  (
    await first<{ reader_epoch: number }>(
      db,
      'SELECT reader_epoch FROM scanning_devices WHERE org_id=? AND scanner_id=?',
      [orgId, scannerId],
    )
  )?.reader_epoch ?? 0;
/** org_id and mode come from the grant row. */
export const addScanningDeviceInsert = (
  g: Grant,
  input: {
    id: string;
    sessionId: string;
    surface: string;
    effectiveSurface: string;
    overrides: unknown;
    inputMode?: string | undefined;
    nfcReader?: unknown;
    adminUserId?: string | undefined;
    deviceKey?: string | undefined;
  },
): GrantedStatement =>
  g.insertSelect(
    'scanning_devices',
    [
      'scanner_id',
      'session_id',
      'surface',
      'effective_surface',
      'overrides',
      'input_mode',
      'nfc_reader',
      'admin_user_id',
      'device_key',
    ],
    [
      input.id,
      input.sessionId,
      input.surface,
      input.effectiveSurface,
      JSON.stringify(input.overrides),
      input.inputMode ?? 'auto',
      input.nfcReader === undefined ? null : JSON.stringify(input.nfcReader),
      input.adminUserId ?? null,
      input.deviceKey ?? null,
    ],
  );
export const addScanningDeviceUpdate = (
  g: Grant,
  scannerId: string,
  surface: string,
  effective: string,
  overrides: unknown,
  inputMode?: string,
  nfcReader?: unknown,
): GrantedStatement =>
  g.update('scanning_devices', {
    set: {
      surface,
      effective_surface: effective,
      overrides: JSON.stringify(overrides),
      ...(inputMode === undefined ? {} : { input_mode: inputMode }),
      ...(nfcReader === undefined ? {} : { nfc_reader: JSON.stringify(nfcReader) }),
    },
    where: { scanner_id: scannerId },
    require: 'one',
  });
export const sessionWatchIds = async (
  db: D1Database,
  orgId: string,
  sessionId: string,
  mode: Mode,
) =>
  (
    await all<{ id: string }>(
      db,
      `SELECT s.id FROM scanning_devices d
      JOIN scanning_sessions p ON p.id=d.session_id AND p.org_id=d.org_id AND p.mode=d.mode
      JOIN scanners s ON s.id=d.scanner_id AND s.org_id=d.org_id AND s.mode=d.mode
      WHERE d.org_id=? AND d.session_id=? AND d.mode=? AND s.device_role='scan' AND s.revoked_at IS NULL`,
      [orgId, sessionId, mode],
    )
  ).map((r) => r.id);
/** Capabilities and the report time are volatile: they never move an epoch. */
export const reportedCapabilitiesStmt = (
  g: Grant,
  scannerId: string,
  capabilities: unknown,
  now: number,
): GrantedStatement =>
  g.update('scanning_devices', {
    tag: RACE_DEVICE_CAPABILITIES,
    set: { capabilities: JSON.stringify(capabilities), reported_at: now },
    where: { scanner_id: scannerId },
    require: 'one',
  });

/** A display that takes the scan role becomes a device; `kind` is the scanner's current kind. */
export const addLinkedDeviceRole = (
  g: Grant,
  scannerId: string,
  kind: string,
  role: string,
  now: number,
): GrantedStatement =>
  g.update('scanners', {
    set: {
      device_role: role,
      kind: kind === 'display' && isStaffDeviceRole(role) ? 'device' : kind,
      updated_at: maxNow(now),
    },
    inc: ['setup_revision'],
    where: { id: scannerId },
    require: 'one',
  });

/** A standalone scanner's device row follows its scanner to the new mode. */
export const addDeviceModeSync = (g: Grant, scannerId: string, mode: string): GrantedStatement =>
  g.update('scanning_devices', {
    set: { mode },
    where: { scanner_id: scannerId, session_id: scannerId },
  });

export const addAdminDeviceRelease = (g: Grant, scannerId: string): GrantedStatement =>
  g.update('scanning_devices', { set: { device_key: null }, where: { scanner_id: scannerId } });

/** At commit, the session still has room for `adding` more live devices (a read earlier can be raced). */
export const sessionRoomCheck = (sessionId: string, adding: number) =>
  rawCheck(
    'config',
    `(SELECT count(*) FROM scanning_devices sd JOIN scanners sc ON sc.id = sd.scanner_id WHERE sd.session_id = ? AND sc.revoked_at IS NULL) < ?`,
    [sessionId, SESSION_DEVICE_CAP - adding],
  );
