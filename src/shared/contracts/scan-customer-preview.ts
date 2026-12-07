import { z } from 'zod';
import { IdSchema, PlainLineSchema } from './common.ts';
import { ScanAdminScopeSchema } from './scan-base.ts';
import { ScanCustomerViewSchema } from './scan-customer.ts';
import { CustomerDisplaySettingsSchema } from './scan-customer-display.ts';
import { ScreenShaSchema } from './scan-screen.ts';

/** What the preview draws: one verdict slot, or the idle (`ready`) and review bodies. */
export const PREVIEW_STATES = ['in', 'out', 'value', 'hold', 'desk', 'ready', 'review'] as const;

/** `POST /scan/devices/{id}/customer-display/preview`: unsaved settings over a made-up scan. */
export const CustomerDisplayPreviewRequestSchema = z.strictObject({
  /** The console's organization: a device token is refused, so the admin scope is the only one. */
  scope: ScanAdminScopeSchema,
  settings: CustomerDisplaySettingsSchema,
  sample: z.strictObject({
    state: z.enum(PREVIEW_STATES),
    firstName: PlainLineSchema(24).optional(),
    /** Which of the rules in `verdict.routes` apply, as a scan of that template or zone would. */
    templateId: IdSchema.optional(),
    zoneId: IdSchema.optional(),
    until: PlainLineSchema(24).optional(),
    partial: z.literal(true).optional(),
  }),
});
export type CustomerDisplayPreviewRequest = z.infer<typeof CustomerDisplayPreviewRequestSchema>;

/** The view the device would be sent, and the mask shas its `ScreenInfo.marks` would list. */
export const CustomerDisplayPreviewSchema = z.strictObject({
  view: ScanCustomerViewSchema,
  marks: z.array(ScreenShaSchema).max(4),
});
