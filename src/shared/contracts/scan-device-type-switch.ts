import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import {
  DeviceTypeReasonSchema,
  DeviceTypeSchema,
  DeviceTypeStatusSchema,
} from './scan-device-type.ts';
import { KioskDeviceSettingsSchema } from './scan-kiosk.ts';
import { ScanningDeviceSchema } from './scanning-sessions.ts';

/** A preset key from `presetsFor(type)` (#631); absent: the type's default. */
const ArrangementSchema = z.string().min(1).max(40);
const KIOSK_ONLY = 'Kiosk settings are for a Kiosk.';
const kioskOnly = (b: { type: string; kiosk?: unknown }) =>
  b.kiosk === undefined || b.type === 'kiosk';

/**
 * `POST /scanning-sessions/{id}/devices/{deviceId}/type`, `scanning:manage` plus the type's plan key.
 * A Kiosk needs `kiosk` unless the device has settings stored (`KIOSK_SETTINGS_REQUIRED`).
 */
export const DeviceTypeSwitchSchema = z
  .strictObject({
    type: DeviceTypeSchema,
    arrangement: ArrangementSchema.optional(),
    kiosk: KioskDeviceSettingsSchema.optional(),
    /** The device's `configRevision` as read; a stale one is 409 `SCANNING_DEVICE_CHANGED`. */
    revision: TimestampSchema,
    /** Check and list warnings; change nothing. */
    dryRun: z.boolean().optional(),
  })
  .refine(kioskOnly, KIOSK_ONLY);
export type DeviceTypeSwitch = z.infer<typeof DeviceTypeSwitchSchema>;

export const DEVICE_TYPE_BULK_MAX = 50;
/** `POST /scanning-sessions/{id}/devices/type`: all or nothing, one audit entry per device. */
export const DeviceTypeBulkSwitchSchema = z
  .strictObject({
    deviceIds: z
      .array(IdSchema)
      .min(1)
      .max(DEVICE_TYPE_BULK_MAX)
      .refine((ids) => new Set(ids).size === ids.length, 'Each device once.'),
    type: DeviceTypeSchema,
    arrangement: ArrangementSchema.optional(),
    kiosk: KioskDeviceSettingsSchema.optional(),
    dryRun: z.boolean().optional(),
  })
  .refine(kioskOnly, KIOSK_ONLY);
export type DeviceTypeBulkSwitch = z.infer<typeof DeviceTypeBulkSwitchSchema>;

/** What the dry run (and the switch) found; none blocks except through an error code. */
export const DeviceTypeWarningCodeSchema = z.enum([
  'kiosk-settings-required',
  'kiosk-reference-missing',
  'no-camera',
  'network-outside',
  'operator-too-small',
  'lock-unavailable',
  'capability-unknown',
  'anyone-can-scan',
]);
export const DeviceTypeWarningSchema = z.strictObject({
  code: DeviceTypeWarningCodeSchema,
  detail: z.string().max(200).optional(),
});

/** What the device will show, from its stored size report: a preview; the device decides live. */
export const DeviceTypeResolvedSchema = z.object({
  type: DeviceTypeSchema,
  shows: DeviceTypeSchema,
  reason: DeviceTypeReasonSchema.nullable(),
});

/** A dry run returns the device unchanged with what the switch would resolve to and warn about. */
export const DeviceTypeSwitchResultSchema = ScanningDeviceSchema.extend({
  typeStatus: DeviceTypeStatusSchema.nullable(),
  resolved: DeviceTypeResolvedSchema,
  warnings: z.array(DeviceTypeWarningSchema).max(16),
});
export type DeviceTypeSwitchResult = z.infer<typeof DeviceTypeSwitchResultSchema>;

export const DeviceTypeBulkSwitchResultSchema = z.object({
  dryRun: z.boolean(),
  devices: z.array(DeviceTypeSwitchResultSchema).max(DEVICE_TYPE_BULK_MAX),
});
