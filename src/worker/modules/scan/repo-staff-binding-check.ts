import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { identifier } from '../../platform/authority-expr.ts';
import {
  KIOSK_STAFF_IDLE_MS,
  KIOSK_STAFF_MAX_MS,
  STAFF_IDLE_MS,
  STAFF_MAX_MS,
  staffLimitsOf,
} from './staff-limits.ts';

/** The binding has not ended: its `staff_until`, else 12 hours after sign-in; a kiosk's cap is 5 minutes whatever `staff_until` says. */
export const bindingNotEnded = (scannerId: string, now: number, deviceRole: unknown): Check =>
  tenantCheck(
    'staff',
    isKioskRole(deviceRole)
      ? 'EXISTS (SELECT 1 FROM scanners s WHERE s.id = ? AND s.org_id = {org} AND s.mode = {mode} AND s.staff_since + ? >= ?)'
      : 'EXISTS (SELECT 1 FROM scanners s WHERE s.id = ? AND s.org_id = {org} AND s.mode = {mode} AND COALESCE(s.staff_until, s.staff_since + ?) >= ?)',
    [scannerId, staffLimitsOf(deviceRole).maxMs, now],
  );

/**
 * SQL (and its binds, in text order) for "device `d` holds a sign-in of person `s` that stands": at the
 * person's current epoch, the person enabled, not idle, not past its end. The one place this is written.
 */
export function liveBindingSql(
  d: string,
  s: string,
  now: number,
): { sql: string; params: number[] } {
  const [dd, ss] = [identifier(d), identifier(s)];
  return {
    sql: `${dd}.staff_auth_epoch = ${ss}.auth_epoch AND ${ss}.disabled_at IS NULL
      AND ? - COALESCE(${dd}.staff_seen_at, 0) <= ? + (${dd}.device_role = 'kiosk') * ?
      AND ? <= (${dd}.device_role = 'kiosk') * (COALESCE(${dd}.staff_since, 0) + ?)
        + (${dd}.device_role <> 'kiosk') * COALESCE(${dd}.staff_until, COALESCE(${dd}.staff_since, 0) + ?)`,
    params: [
      now,
      STAFF_IDLE_MS,
      KIOSK_STAFF_IDLE_MS - STAFF_IDLE_MS,
      now,
      KIOSK_STAFF_MAX_MS,
      STAFF_MAX_MS,
    ],
  };
}
