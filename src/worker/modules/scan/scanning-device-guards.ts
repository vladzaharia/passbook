import { StaffDeviceFieldsSchema } from '../../../shared/contracts/scan-device.ts';
import { isStaffDeviceRole, typeOf } from '../../../shared/scan-roles.ts';
import { ValidationError } from '../../platform/errors.ts';

const STAFF_FIELDS = Object.keys(StaffDeviceFieldsSchema.shape);

/** Add device does not take these yet (SD13); they are refused, never dropped. Edit takes them. */
export function refuseStaffFields(input: Record<string, unknown>): void {
  if (STAFF_FIELDS.some((key) => input[key] !== undefined))
    throw new ValidationError(
      'Owner, sign-in ceiling, alerts and coverage are not available yet.',
      [],
      'STAFF_DEVICE_FIELDS_UNAVAILABLE',
    );
}

/** The kind never changes: a layout is for a Staff device. */
export function refuseScreenLayout(
  role: 'scan' | 'monitor' | 'customer' | 'kiosk',
  input: { surface?: unknown; input?: unknown; nfcReader?: unknown },
): void {
  if (
    !isStaffDeviceRole(role) &&
    (input.surface !== undefined || input.input !== undefined || input.nfcReader !== undefined)
  )
    throw new ValidationError(
      'A screen has no layout. The kind of device cannot change.',
      [],
      'DEVICE_KIND_FIXED',
    );
}

/** The type changes only through the type route: a layout that would flip Scanner and Operator is refused. */
export function refuseTypeChange(
  device: { device_role: string; surface: string },
  input: { surface?: unknown },
): void {
  if (input.surface === undefined) return;
  const to = typeOf(device.device_role, input.surface);
  if (to !== typeOf(device.device_role, device.surface))
    throw new ValidationError(
      'The type of a device changes on its type route (POST .../devices/{id}/type), not here.',
      [],
      'DEVICE_KIND_FIXED',
    );
}
