import { SCAN_HELP_ERROR_STATUS } from '../../../shared/contracts/scan-help.ts';
import {
  SCAN_REACH_FRESH_ACTIONS,
  type ScanReachFreshAction,
  SHARED_REACH_CONFIRM_MS,
} from '../../../shared/contracts/scan-help-events.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';

const FRESH = new Set<string>(SCAN_REACH_FRESH_ACTIONS);

/**
 * A reach action acts on another device's request or scan. On a Shared device the signed-in person's
 * PIN must be from the last 2 min (`staffConfirmedAt`), else 401 `REACH_CONFIRM_REQUIRED`. A Personal
 * device keeps the idle rule; an action on the device's own lane never calls this.
 */
export function requireFreshReach(
  ctx: ServiceContext,
  actor: ScanActor,
  action: ScanReachFreshAction,
): void {
  const device = actor.scanner;
  if (!FRESH.has(action) || !device || !actor.staff) return;
  // A Personal device keeps the idle rule, except a staff-link one: its binding outlives idle, so it proves nothing.
  // A Manager signed in by PIN alone is asked as well: their role comes back only with the PIN.
  if (device.ownership !== 'shared' && device.staffVia !== 'link' && device.staffPinKind !== 'door')
    return;
  const at = device.staffConfirmedAt;
  if (at !== null && ctx.clock.now() - at <= SHARED_REACH_CONFIRM_MS) return;
  ctx.log.info('scan.reach.confirm_required', {
    orgId: actor.orgId,
    code: 'REACH_CONFIRM_REQUIRED',
  });
  throw new AppError(
    'REACH_CONFIRM_REQUIRED',
    SCAN_HELP_ERROR_STATUS.REACH_CONFIRM_REQUIRED,
    'Confirm it is you with your PIN, then try again.',
  );
}
