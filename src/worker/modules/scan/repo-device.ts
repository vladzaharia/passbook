import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { first, run } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';

type Db = D1Database;

const EPOCHS: unique symbol = Symbol('scanner.epochs');
type Epochs = { credential: number; config: number };

/** The device side of a `scanners` row. Console CRUD SQL lives in repo-scanners.ts (stream SC). */
export interface ScannerRow {
  id: string;
  orgId: string;
  mode: Mode;
  kind: 'device' | 'terminal' | 'display';
  deviceRole: 'scan' | 'customer' | 'monitor' | 'kiosk';
  name: string;
  eventId: string | null;
  settings: string;
  timeZone: string;
  tokenPrefix: string | null;
  tokenHash: string | null;
  csrfSecret: string | null;
  pairedAt: number | null;
  expiresAt: number | null;
  lastSeenAt: number | null;
  /** The last request that was not an upload (`POST /batch`, `POST /device`), stamped by the server: the floor for a queued read. */
  contactAt: number | null;
  /** The contact before the last silence of `CONTACT_GAP_MS`, and when the contact after it came: see `graceFloor`. */
  contactPrevAt: number | null;
  onlineSince: number | null;
  revokedAt: number | null;
  staffId: string | null;
  staffSince: number | null;
  /** The staff `auth_epoch` this binding was made under; a different current epoch ends it. */
  staffAuthEpoch: number;
  staffSeenAt: number | null;
  /** When the binding last proved the PIN (sign-in, extend, confirm), or null with no binding. */
  staffConfirmedAt: number | null;
  /** The binding lasts until then, or null for `staffSince` + the default. */
  staffUntil: number | null;
  /** What the binding was made with (`0472`); null for a PIN binding. */
  staffVia: string | null;
  /** The credential factor and PIN kind the binding was made with (`0519`); null before then. */
  staffFactor: string | null;
  staffPinKind: string | null;
  staffBadgeId: string | null;
  /** The pass's generations at bind (`0472`); a move ends the binding. */
  staffBadgeCredentialGeneration: number | null;
  staffBadgeLifecycleGeneration: number | null;
  staffLevel: AssuranceLevel | null;
  /** A step-up held on this binding, and the last user action that kept it. */
  staffStepLevel: AssuranceLevel | null;
  staffStepSeenAt: number | null;
  ownership: 'shared' | 'personal';
  personalStaffId: string | null;
  signInCeiling: ScanRole;
  updatedAt: number;
  hasScreens?: boolean;
  [EPOCHS]?: Epochs;
}

export interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  kind: 'device' | 'terminal' | 'display';
  device_role: 'scan' | 'customer' | 'monitor' | 'kiosk';
  name: string;
  event_id: string | null;
  settings: string;
  time_zone: string;
  token_prefix: string | null;
  token_hash: string | null;
  csrf_secret: string | null;
  paired_at: number | null;
  expires_at: number | null;
  last_seen_at: number | null;
  contact_at: number | null;
  contact_prev_at: number | null;
  online_since: number | null;
  revoked_at: number | null;
  staff_id: string | null;
  staff_since: number | null;
  staff_auth_epoch: number;
  staff_seen_at: number | null;
  staff_confirmed_at: number | null;
  staff_until: number | null;
  staff_via: string | null;
  staff_factor: string | null;
  staff_pin_kind: string | null;
  staff_badge_id: string | null;
  staff_badge_credential_generation: number | null;
  staff_badge_lifecycle_generation: number | null;
  staff_level: AssuranceLevel | null;
  staff_step_level: AssuranceLevel | null;
  staff_step_seen_at: number | null;
  ownership: 'shared' | 'personal';
  personal_staff_id: string | null;
  sign_in_ceiling: ScanRole;
  updated_at: number;
  credential_epoch: number;
  config_epoch: number;
  has_screens: number;
}

/** Whether another device in the scanner's org and mode is a live screen (not a scanner). */
export const HAS_SCREENS_SQL = `EXISTS(SELECT 1 FROM scanners screen WHERE screen.org_id=scanners.org_id AND screen.mode=scanners.mode
    AND screen.device_role!='scan' AND screen.revoked_at IS NULL AND screen.token_hash IS NOT NULL)`;

export const scannerHasScreens = async (db: D1Database, id: string): Promise<boolean> =>
  (
    await first<{ n: number }>(db, `SELECT ${HAS_SCREENS_SQL} AS n FROM scanners WHERE id = ?`, [
      id,
    ])
  )?.n === 1;

export const COLUMNS = `id, org_id, mode, kind, device_role, name, event_id, settings, time_zone, token_prefix, token_hash,
  csrf_secret, paired_at, expires_at, last_seen_at, contact_at, contact_prev_at, online_since, revoked_at, staff_id, staff_since, staff_auth_epoch, staff_seen_at, staff_confirmed_at, staff_until,
  staff_via, staff_factor, staff_pin_kind, staff_badge_id, staff_badge_credential_generation, staff_badge_lifecycle_generation, staff_level, staff_step_level, staff_step_seen_at,
  ownership, personal_staff_id, sign_in_ceiling, updated_at,
  credential_epoch, config_epoch,
  ${HAS_SCREENS_SQL} AS has_screens`;

/**
 * Read with the credential columns in the same row, they are the epochs the actor is later checked
 * against. They hang off the row under a symbol key, like `scan-epochs.ts`: a spread keeps them,
 * `JSON.stringify` and strict zod schemas ignore them.
 */
export const toRow = (r: Raw): ScannerRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  kind: r.kind,
  deviceRole: r.device_role,
  name: r.name,
  eventId: r.event_id,
  settings: r.settings,
  timeZone: r.time_zone,
  tokenPrefix: r.token_prefix,
  tokenHash: r.token_hash,
  csrfSecret: r.csrf_secret,
  pairedAt: r.paired_at,
  expiresAt: r.expires_at,
  lastSeenAt: r.last_seen_at,
  contactAt: r.contact_at,
  contactPrevAt: r.contact_prev_at,
  onlineSince: r.online_since,
  revokedAt: r.revoked_at,
  staffId: r.staff_id,
  staffSince: r.staff_since,
  staffAuthEpoch: r.staff_auth_epoch,
  staffSeenAt: r.staff_seen_at,
  staffConfirmedAt: r.staff_confirmed_at,
  staffUntil: r.staff_until,
  staffVia: r.staff_via,
  staffFactor: r.staff_factor,
  staffPinKind: r.staff_pin_kind,
  staffBadgeId: r.staff_badge_id,
  staffBadgeCredentialGeneration: r.staff_badge_credential_generation,
  staffBadgeLifecycleGeneration: r.staff_badge_lifecycle_generation,
  staffLevel: r.staff_level,
  staffStepLevel: r.staff_step_level,
  staffStepSeenAt: r.staff_step_seen_at,
  ownership: r.ownership,
  personalStaffId: r.personal_staff_id,
  signInCeiling: r.sign_in_ceiling,
  updatedAt: r.updated_at,
  hasScreens: r.has_screens === 1,
  [EPOCHS]: { credential: r.credential_epoch, config: r.config_epoch },
});

export async function getScannerByPrefix(db: Db, prefix: string): Promise<ScannerRow | null> {
  const row = await first<Raw>(db, `SELECT ${COLUMNS} FROM scanners WHERE token_prefix = ?`, [
    prefix,
  ]);
  return row ? toRow(row) : null;
}

export const scannerHasTemplates = async (db: Db, scannerId: string) =>
  !!(await first<{ present: number }>(
    db,
    'SELECT 1 AS present FROM scanner_templates WHERE scanner_id=? LIMIT 1',
    [scannerId],
  ));

export async function getScanner(db: Db, id: string): Promise<ScannerRow | null> {
  const row = await first<Raw>(db, `SELECT ${COLUMNS} FROM scanners WHERE id = ?`, [id]);
  return row ? toRow(row) : null;
}

/** Callers skip the call inside `everyMs` of the last touch; the WHERE keeps it safe against races. */
/** A device that makes no request for this long needs pairing again; each request slides the window. */
export const DEVICE_IDLE_MS = 90 * 86_400_000;
/** The expiry a device is paired with. It is a default, not a limit: activity keeps the device paired. */
export const DEVICE_MAX_MS = 180 * 86_400_000;

export async function touchScanner(
  db: Db,
  id: string,
  now: number,
  ipPrefix: string | null,
  everyMs: number,
  /** False for an upload: it stamps the device as seen but never moves `contact_at`. */
  contact = true,
): Promise<void> {
  // A contact after a real silence of CONTACT_GAP_MS keeps the contact before it (a row from before 0175 has only
  // `last_seen_at`) and starts a new stretch. The stored contact lags the real one by up to `everyMs`, so a stored
  // age of GAP + everyMs is the least that proves a real silence of GAP. While a grace is open neither column moves
  // (a second gap must not re-date the first outage, nor chain graces). No commas: a stamp-only write is matched
  // by tools/authority-scope.ts.
  const gap =
    '? = 1 AND (contact_at <= ? OR contact_at IS NULL AND last_seen_at <= ?) AND (online_since IS NULL OR online_since <= ?)';
  const c = contact ? 1 : 0;
  const silent = [
    c,
    now - CONTACT_GAP_MS - everyMs,
    now - CONTACT_GAP_MS - everyMs,
    now - CONTACT_GRACE_MS,
  ];
  await run(
    db,
    `UPDATE scanners SET last_seen_at = ?, last_ip_prefix = ?,
       contact_prev_at = CASE WHEN ${gap} THEN CASE WHEN contact_at IS NULL THEN last_seen_at ELSE contact_at END ELSE contact_prev_at END,
       online_since = CASE WHEN ${gap} THEN ? ELSE online_since END,
       contact_at = CASE WHEN ? = 1 THEN ? ELSE contact_at END
     WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at <= ?
       OR (? = 1 AND (contact_at IS NULL OR contact_at <= ?)))`,
    [now, ipPrefix, ...silent, ...silent, now, c, now, id, now - everyMs, c, now - everyMs],
  );
}

/**
 * The reconnect grace behind the floor for a queued read. A request after a silence of `CONTACT_GAP_MS` or
 * more keeps the contact before it; for `CONTACT_GRACE_MS` after that request every batch is judged against
 * the pre-gap contact, not the reconnect, so the order of polls, sign-in, a refused sync and upload chunks
 * does not matter to an honest door. Bound for a dishonest door: the floor is never earlier than the last
 * contact the server saw before a real silence of at least `CONTACT_GAP_MS`, and the grace is spent within
 * `CONTACT_GRACE_MS` of the reconnect; a door that stays silent that long gets the same floor. The most the
 * grace adds is that the door was in contact for up to `CONTACT_GRACE_MS` of the span it back-dates over.
 * A row with no `contact_at` yet (before 0175 reached it) falls back to `last_seen_at`.
 */
export const CONTACT_GAP_MS = 3 * 60_000;
export const CONTACT_GRACE_MS = 20 * 60_000;

export function contactFloorOf(
  scanner: Pick<ScannerRow, 'contactAt' | 'contactPrevAt' | 'onlineSince' | 'lastSeenAt'>,
  now: number,
): number {
  const current = scanner.contactAt ?? scanner.lastSeenAt ?? 0;
  return scanner.contactPrevAt !== null &&
    scanner.onlineSince !== null &&
    now - scanner.onlineSince < CONTACT_GRACE_MS
    ? Math.min(current, scanner.contactPrevAt)
    : current;
}

/** Every scanner row is read with its epochs; a row without them was built outside the guard. */
export const scannerEpochsOf = (scanner: ScannerRow): Epochs => {
  const epochs = scanner[EPOCHS];
  if (!epochs)
    throw new AppError('SCAN_EPOCHS_MISSING', 500, 'Scanner epochs were not read with the row.');
  return epochs;
};

export const credentialEpochOf = (scanner: ScannerRow): number =>
  scannerEpochsOf(scanner).credential;
