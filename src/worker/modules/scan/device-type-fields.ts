import type { DeviceTypeFieldsSchema } from '../../../shared/contracts/scan-device-type.ts';
import { deviceTypeOptions, typeView } from '../../../shared/scan-device-types.ts';
import { typeOf } from '../../../shared/scan-roles.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { latestTypeStatus } from './repo-device-type.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';

type Fields = ReturnType<typeof DeviceTypeFieldsSchema.parse>;
export type DeviceTypeFields = Required<Pick<Fields, 'type' | 'view' | 'allowedTypes'>> &
  Pick<Fields, 'typeStatus'>;

/**
 * `type`, what it shows under today's plan (a lapse never raises it), what the device may take, and the
 * newest change's status. A role the server does not know reads as Scanner, the lowest type. A caller on a
 * trip budget passes `status` already started so the read rides its own trip.
 */
export async function deviceTypeFields(
  ctx: ServiceContext,
  row: ScanningDeviceRow,
  status?: ReturnType<typeof latestTypeStatus>,
): Promise<DeviceTypeFields> {
  const [values, typeStatus] = await Promise.all([
    entitlementsOf(ctx, row.org_id),
    status ?? latestTypeStatus(ctx.env.DB, row.org_id, row.mode, row.scanner_id),
  ]);
  const type = typeOf(row.device_role, row.surface) ?? 'scanner';
  return {
    type,
    view: typeView(type, values, row.mode),
    allowedTypes: deviceTypeOptions(values, row.mode, readStoredCapabilities(row.capabilities)),
    typeStatus,
  };
}
