import { meets } from '../../../shared/contracts/assurance.ts';
import { isKioskRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { kioskSettingsOf } from '../kiosk/lookup-gate.ts';
import { kioskPrincipal, type ScanActor } from './actor.ts';
import { mayIdentify } from './identify-scope.ts';
import { scanEpochsOf } from './scan-epochs.ts';

export function profileDeviceOf(actor: ScanActor) {
  if (
    !actor.scanner ||
    !isStaffDeviceRole(actor.scanner.deviceRole) ||
    actor.terminal ||
    actor.apiKeyId ||
    actor.scanningSession?.status !== 'active' ||
    actor.role === null ||
    actor.invalidScannerScope
  )
    return null;
  return { scannerId: actor.scanner.id, sessionId: actor.scanningSession.id };
}

export function requireProfileScanner(actor: ScanActor) {
  const device = profileDeviceOf(actor);
  if (!device) throw new ForbiddenError();
  return device;
}

/** Guest endpoints can request a private decision. Only the named employee guard can view it. */
export function requireReviewDevice(actor: ScanActor) {
  if (!isKioskRole(actor.scanner?.deviceRole))
    return { ...requireProfileScanner(actor), lobby: false };
  const settings = kioskSettingsOf(actor);
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    !actor.scanner ||
    actor.terminal ||
    actor.apiKeyId ||
    actor.invalidScannerScope ||
    actor.staff ||
    actor.scanner.staffId ||
    actor.scanningSession?.status !== 'active' ||
    !settings?.entries.pass ||
    settings.direction === 'out'
  )
    throw new ForbiddenError();
  kioskPrincipal(actor);
  return { scannerId: actor.scanner.id, sessionId: actor.scanningSession.id, lobby: true };
}

export function profileActorDigest(actor: ScanActor) {
  const epochs = scanEpochsOf(actor);
  return sha256Hex(
    JSON.stringify([
      actor.orgId,
      actor.mode,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      actor.scanner?.staffSince,
      actor.event?.id,
      epochs?.scanner,
      epochs?.staff,
      epochs?.session,
    ]),
  );
}

export function audienceAllows(actor: ScanActor, audienceId: string) {
  if (audienceId === 'staff' || audienceId === 'front-desk') return true;
  if (audienceId === 'manager') return actor.staff?.role === 'manager';
  return audienceId === `session/${actor.scanningSession?.id}`;
}

export function profileViewer(actor: ScanActor) {
  const staff = scanEpochsOf(actor)?.staff;
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    !isStaffDeviceRole(actor.scanner?.deviceRole) ||
    !staff ||
    staff.oneAct ||
    !actor.staff ||
    staff.id !== actor.staff.id ||
    actor.staff.pinResetRequired ||
    !mayIdentify(actor) ||
    (actor.staff.level && !meets(actor.staff.level, 'medium')) ||
    !['manager', 'desk'].includes(actor.staff.role) ||
    !['manager', 'desk'].includes(actor.role ?? '')
  )
    return null;
  return staff;
}
