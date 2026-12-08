import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import { ScanWatchSchema } from '../../../shared/contracts/scan-setups.ts';
import type { Grant } from '../../platform/authority.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { all, chunk, first, placeholders } from '../../platform/db.ts';
import { userLabelSql } from '../orgs/repo-user-label.ts';
import { CLEAR_STAFF_BINDING } from './staff-binding-clear.ts';

export interface SetupMeta {
  scanner_id: string;
  session_id?: string | null;
  admin_session: number;
  admin_user_id: string | null;
  admin_name: string | null;
  watch: string | null;
  /** The owning scanner's setup revision. */
  revision: number;
}
// No admin-binding check on this read: `admin_user_id` is insert-only and a revoke bumps `credential_epoch`.
export async function setupMetas(db: D1Database, orgId: string | null, ids: string[]) {
  const pages = await Promise.all(
    chunk(ids, 90).map((part) =>
      all<SetupMeta>(
        db,
        `SELECT m.*,(SELECT d.session_id FROM scanning_devices d WHERE d.scanner_id=m.scanner_id AND d.org_id=m.org_id) AS session_id,${userLabelSql('m.admin_user_id', 'm.org_id', false)} AS admin_name,(SELECT s.setup_revision FROM scanners s WHERE s.id=m.scanner_id AND s.org_id=m.org_id) AS revision FROM scanner_setups m WHERE m.scanner_id IN (${placeholders(part.length)})${orgId === null ? '' : ' AND m.org_id=?'}`,
        [...part, ...(orgId === null ? [] : [orgId])],
      ),
    ),
  );
  return pages.flat();
}

export const setupMeta = (db: D1Database, orgId: string, scannerId: string) =>
  first<SetupMeta>(
    db,
    `SELECT m.*,(SELECT d.session_id FROM scanning_devices d WHERE d.scanner_id=m.scanner_id AND d.org_id=m.org_id) AS session_id,${userLabelSql('m.admin_user_id', 'm.org_id', false)} AS admin_name,(SELECT s.setup_revision FROM scanners s WHERE s.id=m.scanner_id AND s.org_id=m.org_id) AS revision FROM scanner_setups m WHERE m.org_id=? AND m.scanner_id=?`,
    [orgId, scannerId],
  );

export const setupRevisionOf = async (db: D1Database, orgId: string, scannerId: string) =>
  (
    await first<{ n: number }>(
      db,
      'SELECT setup_revision AS n FROM scanners WHERE org_id = ? AND id = ?',
      [orgId, scannerId],
    )
  )?.n ?? null;

export const adminSetupId = async (db: D1Database, orgId: string, mode: Mode, userId: string) =>
  (
    await first<{ scanner_id: string }>(
      db,
      `SELECT m.scanner_id FROM scanner_setups m JOIN scanners s ON s.id=m.scanner_id
    WHERE m.org_id=? AND m.mode=? AND m.admin_user_id=? AND s.revoked_at IS NULL`,
      [orgId, mode, userId],
    )
  )?.scanner_id ?? null;

/** Moving to another role ends a staff sign-in the old role allowed. */
export const addDeviceRole = (
  g: Grant,
  scannerId: string,
  currentRole: string,
  role: string,
  now: number,
) =>
  g.update('scanners', {
    set: {
      device_role: role,
      updated_at: maxNow(now),
      ...(currentRole === role ? {} : CLEAR_STAFF_BINDING),
    },
    inc: ['setup_revision'],
    where: { id: scannerId },
    require: 'one',
  });

export const addSetupAcceptsClear = (g: Grant, scannerId: string, now: number) =>
  g.update('scanners', {
    set: { event_id: null, updated_at: maxNow(now) },
    inc: ['setup_revision'],
    where: { id: scannerId },
    require: 'one',
  });

export async function watchedScanners(db: D1Database, orgId: string, mode: Mode, ids: string[]) {
  if (!ids.length) return [];
  return all<{ id: string }>(
    db,
    `SELECT id FROM scanners WHERE org_id=? AND mode=? AND revoked_at IS NULL
    AND device_role='scan' AND id IN (${placeholders(ids.length)})`,
    [orgId, mode, ...ids],
  );
}

export function watchOf(meta: SetupMeta | null): z.infer<typeof ScanWatchSchema> | null {
  return meta?.watch ? ScanWatchSchema.parse(JSON.parse(meta.watch)) : null;
}

/** Sessions of this org and mode (any status: a watch may follow a paused or ended one). */
export async function watchedSessions(db: D1Database, orgId: string, mode: Mode, ids: string[]) {
  if (!ids.length) return [];
  return all<{ id: string }>(
    db,
    `SELECT id FROM scanning_sessions WHERE org_id=? AND mode=? AND id IN (${placeholders(ids.length)})`,
    [orgId, mode, ...ids],
  );
}

export async function watchedEvent(db: D1Database, orgId: string, mode: Mode, id: string) {
  return first<{ id: string }>(
    db,
    'SELECT id FROM scan_events WHERE org_id=? AND mode=? AND id=?',
    [orgId, mode, id],
  );
}

/** Zones are org data (no mode); an archived zone cannot be newly watched. */
export async function watchedZones(db: D1Database, orgId: string, ids: string[]) {
  if (!ids.length) return [];
  return all<{ id: string }>(
    db,
    `SELECT id FROM scan_zones WHERE org_id=? AND archived_at IS NULL AND id IN (${placeholders(ids.length)})`,
    [orgId, ...ids],
  );
}
