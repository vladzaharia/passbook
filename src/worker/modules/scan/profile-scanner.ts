import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ScanActor } from './actor.ts';
import { scanEpochsOf } from './scan-epochs.ts';

export function requireProfileScanner(actor: ScanActor) {
  if (
    !actor.scanner ||
    !isStaffDeviceRole(actor.scanner.deviceRole) ||
    actor.terminal ||
    actor.apiKeyId ||
    actor.scanningSession?.status !== 'active' ||
    actor.role === null ||
    actor.invalidScannerScope
  )
    throw new ForbiddenError();
  return { scannerId: actor.scanner.id, sessionId: actor.scanningSession.id };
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
