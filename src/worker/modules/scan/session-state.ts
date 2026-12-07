import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import {
  type AppError,
  ConflictError,
  ForbiddenError,
  UnauthenticatedError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { scannerCredentialLost } from './scanner-credential-lost.ts';

/**
 * Why the session read lost its authority. Only a lost credential (`scannerCredentialLost`) unpairs the
 * device. An admin-driven device is refused (403); any other drift, a moved credential epoch included, is
 * a 409 and the client refetches.
 */
export async function authorityLost(ctx: ServiceContext, actor: ScanActor): Promise<AppError> {
  if (actor.principal !== 'scanner')
    return new ForbiddenError('Your access changed. Reload and retry.', 'SCAN_ACCESS_CHANGED');
  if (!actor.scanner)
    return new UnauthenticatedError('Pair this scanner to continue.', 'SCANNER_UNAUTHENTICATED');
  // The credential authenticated at the guard and is gone now: the same answer as every grant refusal.
  if (await scannerCredentialLost(ctx, actor))
    return new UnauthenticatedError('Pair this device again.', 'SCANNER_REPAIR');
  return new ConflictError('Configuration changed. Reload and retry.', 'SCAN_CONFIG_CHANGED');
}

export function stateOf(ctx: ServiceContext, actor: ScanActor): ScanSession['state'] {
  if (actor.invalidScannerScope) return 'unassigned';
  const now = ctx.clock.now();
  if (
    isStaffDeviceRole(actor.scanner?.deviceRole) &&
    actor.principal === 'scanner' &&
    actor.settings.staffSignIn &&
    actor.role === null
  )
    return 'staff_required';
  if (
    isStaffDeviceRole(actor.scanner?.deviceRole) &&
    actor.templateIds.length === 0 &&
    !actor.settings.acceptAllTemplates
  )
    return 'unassigned';
  if (actor.event && now < actor.event.opensAt) return 'not_open';
  if (actor.event && now > actor.event.closesAt) return 'closed';
  return 'ready';
}
