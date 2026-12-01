import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { KioskDeviceSettingsSchema, KioskPatchSchema, KioskPresetIdSchema } from './scan-kiosk.ts';
import { CreateScanningDeviceSchema, UpdateScanningDeviceSchema } from './scanning-sessions.ts';

/** `POST …/devices`: a Staff device, a Screen, or a kiosk (`deviceRole: 'kiosk'` with its settings). */
export const CreateSessionDeviceSchema = z.union([
  z.strictObject({
    deviceRole: z.literal('kiosk'),
    name: PlainLineSchema(40).optional(),
    kiosk: KioskDeviceSettingsSchema,
  }),
  CreateScanningDeviceSchema,
]);

/** `PATCH …/devices/{id}`: the usual edit, or a kiosk's name and settings (a partial `kiosk`). */
export const UpdateSessionDeviceSchema = z.union([
  KioskPatchSchema.extend({
    name: PlainLineSchema(40).optional(),
    revision: TimestampSchema.optional(),
  }),
  UpdateScanningDeviceSchema,
]);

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
