import type { Context } from 'hono';
import { SCAN_TYPE_HEADER } from '../../../shared/contracts/scan-device-type.ts';
import { typeOf } from '../../../shared/scan-roles.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ScanActor } from './actor.ts';
import { observedScanningSession } from './scanning-workspace-observation.ts';

/** The type read, the offline batches (their own window, T4b) and the capability report never answer the fence. */
const UNFENCED = /(?:^|\/)scan\/(?:device(?:\/type)?|batch)\/?$/;

/**
 * A device names the type it runs as; a header that differs from the stored type refuses, so a device
 * switched in the console stops acting as its old type. The stored type comes from this request's
 * guard reads, which a switch's `config_epoch` bump already refuses to serve from a stale cache entry.
 * A missing header passes; a key acts as its terminal and sends none.
 */
export function assertTypeFence(c: Context<AppBindings>, actor: ScanActor): void {
  const claimed = c.req.header(SCAN_TYPE_HEADER);
  if (
    claimed === undefined ||
    actor.principal !== 'scanner' ||
    !actor.scanner ||
    UNFENCED.test(c.req.path)
  )
    return;
  const stored = typeOf(actor.scanner.deviceRole, observedScanningSession(actor)?.device.surface);
  if (claimed !== stored)
    throw new ConflictError(
      'This device was switched to another type. Reload it.',
      'DEVICE_TYPE_CHANGED',
    );
}

/**
 * A kiosk's own gate answers 403 to a screen that was switched to Kiosk but still reads as its old type,
 * so a switched device would never learn of the switch. The kiosk role fixes the stored type: check the claim first.
 */
export function assertKioskTypeClaim(c: Context<AppBindings>): void {
  const claimed = c.req.header(SCAN_TYPE_HEADER);
  if (claimed === undefined || claimed === 'kiosk' || UNFENCED.test(c.req.path)) return;
  throw new ConflictError(
    'This device was switched to another type. Reload it.',
    'DEVICE_TYPE_CHANGED',
  );
}
