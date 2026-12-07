import type { ScanIdentifySetting } from '../../../shared/contracts/scan-base.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { ForbiddenError } from '../../platform/errors.ts';

/** Only a staff device may start Look up: a kiosk, customer screen or monitor saves `identify` as `off` or not at all. */
export function assertIdentifySave(
  deviceRole: unknown,
  identify: ScanIdentifySetting | undefined,
): void {
  if (identify === undefined || identify === 'off' || isStaffDeviceRole(deviceRole)) return;
  throw new ForbiddenError(SCAN_IDENTIFY_COPY.errors.IDENTIFY_DEVICE, 'IDENTIFY_DEVICE');
}
