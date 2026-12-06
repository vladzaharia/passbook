import { z } from 'zod';
import { isKioskRole } from '../scan-roles.ts';
import { IdSchema } from './common.ts';
import { CreatableDeviceRoleSchema } from './scan-device.ts';
import {
  KioskDeviceSettingsSchema,
  KioskPatchSchema,
  KioskPinLockScopeSchema,
  KioskPresetIdSchema,
} from './scan-kiosk.ts';
import { CreateScanningDeviceSchema, UpdateScanningDeviceSchema } from './scanning-sessions.ts';

const KIOSK_ONLY = 'A Lobby takes a name and Lobby settings; other devices take no Lobby settings.';

/**
 * `POST …/devices`: a Staff device, a Screen, or a kiosk (`deviceRole: 'kiosk'` with `kiosk`). One flat
 * object, so a client of the plain device create still validates; the service parses a non-kiosk body
 * with `CreateScanningDeviceSchema` for its own rules.
 */
export const CreateSessionDeviceSchema = z
  .strictObject({
    ...CreateScanningDeviceSchema.shape,
    deviceRole: z.enum([...CreatableDeviceRoleSchema.options, 'kiosk']).default('scan'),
    kiosk: KioskDeviceSettingsSchema.optional(),
  })
  .refine((d) => isKioskRole(d.deviceRole) === (d.kiosk !== undefined), {
    path: ['kiosk'],
    message: KIOSK_ONLY,
  })
  .refine((d) => !isKioskRole(d.deviceRole) || d.surface === undefined, {
    path: ['surface'],
    message: KIOSK_ONLY,
  });
export type KioskCreate = z.infer<typeof CreateSessionDeviceSchema> & {
  deviceRole: 'kiosk';
  kiosk: z.infer<typeof KioskDeviceSettingsSchema>;
};
export const isKioskCreate = (d: z.infer<typeof CreateSessionDeviceSchema>): d is KioskCreate =>
  isKioskRole(d.deviceRole) && d.kiosk !== undefined;

/** `PATCH …/devices/{id}`: the usual edit, or a kiosk's name and settings (a partial `kiosk`). */
export const UpdateSessionDeviceSchema = z.strictObject({
  ...UpdateScanningDeviceSchema.shape,
  kiosk: KioskPatchSchema.shape.kiosk.optional(),
});
export type KioskUpdate = z.infer<typeof UpdateSessionDeviceSchema> & {
  kiosk: NonNullable<z.infer<typeof UpdateSessionDeviceSchema>['kiosk']>;
};

/** A preset fills the form; the walk-in template and agreements are the admin's pick. */
export const KioskPresetSchema = z.strictObject({
  id: KioskPresetIdSchema,
  label: z.string().min(1).max(40),
  settings: KioskDeviceSettingsSchema.omit({ walkIn: true, presetId: true }).extend({
    walkIn: KioskDeviceSettingsSchema.shape.walkIn
      .unwrap()
      .omit({ templateId: true, agreementIds: true })
      .nullable(),
  }),
});
export type KioskPreset = z.infer<typeof KioskPresetSchema>;
export const KioskPresetListSchema = z.strictObject({
  items: z.array(KioskPresetSchema).length(9),
});

export const KioskDeviceParamsSchema = z.strictObject({ id: IdSchema, deviceId: IdSchema });

/** `POST …/clear-pin-lock`: the kiosk's own counters are gone, and the org-wide kiosk counter too when it was spent. The state is read after clearing. */
export const KioskPinLockSchema = z.strictObject({
  scannerId: IdSchema,
  pinLocked: z.boolean(),
  pinLockScope: KioskPinLockScopeSchema,
});
