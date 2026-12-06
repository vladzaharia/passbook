import { identifyOf } from '../../../shared/scan-defaults.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ScanActor } from './actor.ts';
import { effectiveRole } from './rules.ts';

/** The slice of an actor `mayIdentify` reads. */
export type IdentifyActor = Pick<
  ScanActor,
  'principal' | 'settings' | 'staff' | 'scanner' | 'scanningSession'
>;

/**
 * Who may use identify mode. A Console admin, a manager, a staff member with the `identify` flag,
 * or anyone on a device whose `identify` setting is not `off`. A revoked device or a paused or ended session never identifies.
 * Kiosk, customer, monitor and terminal devices are refused (`IDENTIFY_DEVICE`) before this is asked.
 */
export function mayIdentify(actor: IdentifyActor): boolean {
  if (actor.principal === 'admin') return true;
  const scanner = actor.scanner;
  if (!scanner || !isStaffDeviceRole(scanner.deviceRole)) return false;
  if (scanner.revokedAt !== null) return false;
  if (actor.scanningSession && actor.scanningSession.status !== 'active') return false;
  return (
    effectiveRole({
      principal: actor.principal,
      staffRole: actor.staff?.role ?? null,
      settings: actor.settings,
    }) === 'manager' ||
    actor.staff?.identify === true ||
    identifyOf(actor.settings) !== 'off'
  );
}
