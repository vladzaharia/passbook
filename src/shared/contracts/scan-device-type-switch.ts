import { z } from 'zod';
import { IdSchema, ProblemSchema, TimestampSchema } from './common.ts';
import {
  DeviceTypeKeySchema,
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
  /** No camera but a reader present; no camera and no reader refuses as `no-input`. */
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

/** Why a device cannot take the type. `plan` names the key the plan lacks (`DEVICE_TYPE_UNSUPPORTED` for an arrangement, `FEATURE_NOT_INCLUDED` for a type). */
export const DeviceTypeRefusalSchema = z.strictObject({
  code: z.enum([
    'DEVICE_TYPE_UNSUPPORTED',
    'KIOSK_SETTINGS_REQUIRED',
    'KIOSK_SETTINGS_INVALID',
    'SCREEN_SETTINGS_INVALID',
    'FEATURE_NOT_INCLUDED',
    'SCANNING_DEVICE_CHANGED',
  ]),
  reason: DeviceTypeReasonSchema.optional(),
  plan: DeviceTypeKeySchema.optional(),
});

/** A dry run returns the device unchanged with what the switch would resolve to and warn about. */
export const DeviceTypeSwitchResultSchema = ScanningDeviceSchema.extend({
  typeStatus: DeviceTypeStatusSchema.nullable(),
  resolved: DeviceTypeResolvedSchema,
  warnings: z.array(DeviceTypeWarningSchema).max(16),
  /** Dry run only: set when the switch would be refused for this device (200); null otherwise. */
  refusal: DeviceTypeRefusalSchema.nullable(),
});
export type DeviceTypeSwitchResult = z.infer<typeof DeviceTypeSwitchResultSchema>;

export const DeviceTypeBulkSwitchResultSchema = z.object({
  dryRun: z.boolean(),
  devices: z.array(DeviceTypeSwitchResultSchema).max(DEVICE_TYPE_BULK_MAX),
});

/**
 * A refused bulk switch (4xx) changes nothing and names every refused device. `feature` carries the
 * missing plan key for `FEATURE_NOT_INCLUDED` and for `DEVICE_TYPE_UNSUPPORTED` on an arrangement.
 */
export const DeviceTypeBulkProblemSchema = ProblemSchema.extend({
  devices: z
    .array(z.strictObject({ id: IdSchema, code: DeviceTypeRefusalSchema.shape.code }))
    .max(DEVICE_TYPE_BULK_MAX),
});
