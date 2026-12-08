import { ZoneIdsSchema } from '../../../shared/contracts/scan-access.ts';
import {
  defaultAlerts,
  type StaffDeviceFields,
  StaffDeviceFieldsSchema,
} from '../../../shared/contracts/scan-device.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { roleOfStoredSurface } from '../../../shared/scan-surfaces.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { entitled } from '../../platform/entitlements.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ScannerPatch } from './repo-scanners.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';
import { getStaff } from './repo-staff.ts';
import { sessionZoneIds } from './repo-zones.ts';

/** A Staff device's own settings as stored; absent on any other kind. */
export function staffFieldsOf(row: ScanningDeviceRow): StaffDeviceFields {
  // A row read for a device's own session (not the admin read) carries no staff columns.
  if (!isStaffDeviceRole(roleOfStoredSurface(row.surface)) || row.ownership === undefined)
    return {};
  const zones = ZoneIdsSchema.safeParse(row.coverage == null ? null : JSON.parse(row.coverage));
  return {
    ownership: row.ownership,
    personalStaffId: row.personal_staff_id,
    signInCeiling: row.sign_in_ceiling,
    alerts:
      row.alerts ??
      defaultAlerts(row.effective_surface === 'operator' ? 'operator' : 'phone', row.ownership),
    coverage: zones.success ? zones.data : null,
  };
}

const STAFF_KEYS = Object.keys(StaffDeviceFieldsSchema.shape) as (keyof StaffDeviceFields)[];
export const hasStaffFields = (input: StaffDeviceFields) =>
  STAFF_KEYS.some((key) => input[key] !== undefined);

/** What the edit writes, and the plan checks for what it newly uses (Personal, Ring, a coverage). */
export async function staffFieldPatch(
  db: D1Database,
  row: ScanningDeviceRow,
  input: StaffDeviceFields,
): Promise<{ patch: ScannerPatch; checks: Check[] }> {
  if (!isStaffDeviceRole(roleOfStoredSurface(row.surface)))
    throw new ValidationError(
      'Owner, sign-in ceiling, alerts and coverage are for a Staff device.',
      [],
      'DEVICE_KIND_FIXED',
    );
  const ownership = input.ownership ?? row.ownership;
  const personal =
    ownership === 'shared'
      ? null
      : input.personalStaffId === undefined
        ? row.personal_staff_id
        : input.personalStaffId;
  if (ownership === 'personal') {
    if (personal === null)
      throw new ValidationError('A Personal device names its person.', [
        { path: 'personalStaffId', message: 'Name the person.' },
      ]);
    if (row.kind !== 'device')
      throw new ValidationError('Only a Staff device can be Personal.', [], 'DEVICE_KIND_FIXED');
    const staff = await getStaff(db, row.org_id, personal, row.mode);
    if (!staff || staff.disabledAt !== null)
      throw new ValidationError('Pick an active staff member.', [
        { path: 'personalStaffId', message: 'Not an active staff member.' },
      ]);
  } else if (input.personalStaffId !== undefined && input.personalStaffId !== null)
    throw new ValidationError('A Shared device names nobody.', [
      { path: 'personalStaffId', message: 'Leave empty when Shared.' },
    ]);
  if (input.coverage) {
    const zones = await sessionZoneIds(db, row.org_id, row.session_id);
    if (input.coverage.some((id) => !zones.includes(id)))
      throw new ValidationError('Pick zones of this session.', [
        { path: 'coverage', message: 'Not a zone of this session.' },
      ]);
  }
  const patch: ScannerPatch = {
    ...(input.ownership === undefined && input.personalStaffId === undefined
      ? {}
      : { ownership, personalStaffId: personal }),
    ...(input.signInCeiling === undefined ? {} : { signInCeiling: input.signInCeiling }),
    ...(input.alerts === undefined ? {} : { alerts: input.alerts }),
    ...(input.coverage === undefined
      ? {}
      : { coverage: input.coverage === null ? null : JSON.stringify(input.coverage) }),
  };
  const newlyUsed =
    (ownership === 'personal' && row.ownership !== 'personal') ||
    (input.alerts === 'ring' && row.alerts !== 'ring') ||
    (input.coverage != null && row.coverage === null);
  return {
    patch,
    checks: newlyUsed ? [entitled('scanning.approvals', undefined, { testWaived: true })] : [],
  };
}
