import { z } from 'zod';
import { ScannerSettingsWriteSchema } from './scan.ts';
import { CustomerDisplaySettingsSchema } from './scan-customer-display.ts';
import { ScreenScenesSchema } from './scan-settings-spec.ts';
import { BrightnessSettingsReadSchema, BrightnessSettingsSchema } from './screen-brightness.ts';

/**
 * The Screen group a session may hold: Buddy, scenes and brightness of the customer screen. No
 * routing, words or door-security field belongs at the session level here.
 */
const sessionScreen = CustomerDisplaySettingsSchema.pick({
  buddy: true,
  scenes: true,
  brightness: true,
});
export const SessionDisplaySettingsSchema = z.strictObject({ customer: sessionScreen.optional() });

/** A stored session read: an unreadable field reads as absent, unknown keys are dropped. */
export const SessionDisplaySettingsReadSchema = z
  .object({
    customer: z
      .object({
        buddy: z.boolean().optional().catch(undefined),
        scenes: ScreenScenesSchema.optional().catch(undefined),
        brightness: BrightnessSettingsReadSchema.optional().catch(undefined),
      })
      .optional()
      .catch(undefined)
      .meta({ type: 'object' }),
  })
  .optional()
  .catch(undefined)
  .meta({
    // The OpenAPI generator cannot describe `.catch`; the write schema documents each field.
    type: 'object',
    description:
      'Same fields as the write body (`display.customer`). An unreadable field is absent.',
  });

/**
 * The Screen keys a PATCH can remove: `null` deletes the stored key, so the level follows its parent
 * again. Every other key, door-security fields above all, stays non-nullable: it cannot be removed,
 * so strictest-wins across levels is untouched.
 */
export const REMOVABLE_SCREEN_KEYS = ['sound', 'appearance'] as const;
export const REMOVABLE_CUSTOMER_KEYS = ['buddy', 'scenes', 'brightness'] as const;

const removable = {
  sound: z.boolean().nullable().optional(),
  appearance: z.enum(['system', 'light', 'dark']).nullable().optional(),
};
const customerRemovable = {
  buddy: z.boolean().nullable().optional(),
  scenes: ScreenScenesSchema.nullable().optional(),
  brightness: BrightnessSettingsSchema.nullable().optional(),
};

/** A setup or scanner PATCH: the write schema with `null` on the removable Screen keys. */
export const ScannerSettingsPatchSchema = ScannerSettingsWriteSchema.partial().extend({
  ...removable,
  display: ScannerSettingsWriteSchema.shape.display
    .unwrap()
    .extend({ customer: CustomerDisplaySettingsSchema.extend(customerRemovable).optional() })
    .optional(),
});

/** A session PATCH: the write schema with the session Screen group and `null` on removable keys. */
export const sessionSettingsPatch = <T extends z.ZodObject>(write: T) =>
  write.partial().extend({
    ...removable,
    display: SessionDisplaySettingsSchema.extend({
      customer: sessionScreen.extend(customerRemovable).optional(),
    }).optional(),
  });
