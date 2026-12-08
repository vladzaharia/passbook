import { z } from 'zod';
import { IdSchema } from './common.ts';
import { ScannerSettingsWriteSchema } from './scan.ts';
import { SESSION_DEVICE_CAP } from './scan-access.ts';
import { ScanCameraSettingSchema, ScanIdentifySettingSchema } from './scan-base.ts';

/** What a create or an edit of a device's overrides accepts: the layout key must be in the registry. Same keys as `ScanDeviceOverridesSchema`, which reads keep lenient, less `reader`, which writes refuse. */
export const ScanDeviceOverridesWriteSchema = ScannerSettingsWriteSchema.pick({
  flow: true,
  inputs: true,
  direction: true,
  lookup: true,
  showPhoto: true,
  monitorAudience: true,
  appearance: true,
  display: true,
})
  .extend({
    follows: z.array(IdSchema).min(1).max(SESSION_DEVICE_CAP).optional(),
    /** No default: an absent override follows the session. */
    identify: ScanIdentifySettingSchema.optional(),
    camera: ScanCameraSettingSchema.optional(),
  })
  .partial()
  .strict();
