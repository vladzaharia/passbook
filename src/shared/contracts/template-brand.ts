import { z } from 'zod';
import { IdSchema } from './common.ts';
import { TemplateDetailSchema } from './templates.ts';

/** `brandId: null` is the organization itself, the default brand. */
export const SetTemplateBrandSchema = z.object({ brandId: IdSchema.nullable() });
export const SetTemplateBrandResponseSchema = z.object({ template: TemplateDetailSchema });

/** An empty `brandId` names the organization. */
export const TemplateBrandPreviewQuerySchema = z.object({
  brandId: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(IdSchema.nullable()),
});
export const TemplateBrandPreviewSchema = z.object({
  /** Live passes of the template that keep their brand until a Live release carries the new one. */
  livePassesStay: z.number().int().nonnegative(),
  /** The brand the Live passes carry: that of the newest Live release (null: the organization). Stays correct after the release. */
  stayBrandId: IdSchema.nullable(),
  /** Live passes of the template, whatever the draft brand: "N passes stay on X". */
  livePasses: z.number().int().nonnegative(),
});
