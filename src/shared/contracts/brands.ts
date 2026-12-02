import { z } from 'zod';
import { IdSchema, PageQuerySchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { BrandingSlotSchema, OrgBrandingSchema } from './orgs.ts';

/** The look a brand overrides. Images are set by their own upload endpoints, so they are not accepted here. */
export const BrandBrandingInputSchema = OrgBrandingSchema.pick({
  accent: true,
  supportEmail: true,
  supportUrl: true,
  passColors: true,
  logoHasName: true,
}).strict();

export const BrandNameSchema = PlainLineSchema(80);

export const BrandStatusSchema = z.enum(['active', 'retiring', 'archived']);

export const BrandAppleSchema = z.object({
  identityId: IdSchema,
  passTypeIdentifier: z.string(),
  status: z.string(),
});
export const BrandGoogleSchema = z.object({ issuerId: z.string(), status: z.string() });

/** `id: null` with `default: true` is the organization itself, the default brand. */
export const BrandSchema = z.object({
  id: IdSchema.nullable(),
  default: z.boolean(),
  name: z.string(),
  branding: OrgBrandingSchema,
  /** Download paths of the brand's own logo and icon (@3x; `/2x` for the small one); null when unset. */
  logoUrl: z.string().nullable(),
  iconUrl: z.string().nullable(),
  status: BrandStatusSchema,
  apple: BrandAppleSchema.nullable(),
  google: BrandGoogleSchema.nullable(),
  templates: z.number().int().nonnegative(),
  passes: z.number().int().nonnegative(),
  createdAt: TimestampSchema.nullable(),
  updatedAt: TimestampSchema.nullable(),
  revision: z.number().int().nonnegative(),
});
export type Brand = z.infer<typeof BrandSchema>;

/** `limit` is the `identity.managed` cap (null: none); the organization holds one slot, each active brand another. */
export const BrandSlotsSchema = z.object({
  limit: z.number().int().nonnegative().nullable(),
  apple: z.number().int().nonnegative(),
  google: z.number().int().nonnegative(),
  brands: z.number().int().nonnegative(),
});

export const BrandListQuerySchema = PageQuerySchema;

/** The organization (the default brand) leads the first page; `slots` is the same on every page. */
export const BrandListSchema = z.object({
  items: z.array(BrandSchema),
  nextCursor: z.string().nullable(),
  slots: BrandSlotsSchema,
});

export const CreateBrandSchema = z.object({
  name: BrandNameSchema,
  branding: BrandBrandingInputSchema.optional(),
});

export const UpdateBrandSchema = z.object({
  name: BrandNameSchema.optional(),
  /** Replaces the brand's overrides. */
  branding: BrandBrandingInputSchema.optional(),
  expectedRevision: z.number().int().positive(),
});

export const BrandParamSchema = z.object({ orgId: IdSchema, brandId: IdSchema });
export const BrandImageParamSchema = BrandParamSchema.extend({ slot: BrandingSlotSchema });
export const BrandImageDownloadParamSchema = BrandImageParamSchema.extend({
  scale: z.enum(['2x', '3x']),
});
