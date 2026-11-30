import { z } from 'zod';
import { pageOf, TimestampSchema } from './common.ts';

const Minor = z.number().int().nullable();

export const CatalogMeterSchema = z.object({
  kind: z.enum(['hard', 'blocks', 'review', 'agreed']),
  included: z.number().optional(),
  blockSize: z.number().optional(),
  blockMinor: z.number().optional(),
  upTo: z.number().optional(),
});

export const CatalogPlanSchema = z.object({
  id: z.string(),
  name: z.string(),
  rank: z.number().int().nullable(),
  monthlyMinor: Minor,
  annualMinor: Minor,
  sellable: z.boolean(),
  quoted: z.boolean(),
  billable: z.boolean(),
  iconKey: z.string().nullable(),
  meters: z.record(z.string(), CatalogMeterSchema).nullable(),
});

const AddonGrantSchema = z.union([
  z.object({ key: z.string(), add: z.number() }),
  z.object({ key: z.string(), set: z.union([z.number(), z.string()]) }),
]);

export const CatalogAddonSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['pack', 'feature', 'timeboxed', 'one_off']),
  grants: z.array(AddonGrantSchema),
  includedFrom: z.string().nullable(),
  requires: z.array(z.string()),
  discountable: z.boolean(),
  sellable: z.boolean(),
  listed: z.boolean(),
  perUnit: z.boolean(),
  iconKey: z.string(),
  plans: z.record(z.string(), z.object({ priceMinor: z.number().int() })),
});

export const CatalogEventPassSizeSchema = z.object({
  id: z.string(),
  priceMinor: z.number().int(),
  attendees: z.number().int(),
  scanners: z.number().int(),
  staff: z.number().int(),
  emails: z.number().int(),
  extraPer100Minor: Minor,
});

export const CatalogEventPassSchema = z.object({
  sizes: z.array(CatalogEventPassSizeSchema),
  doorDays: z.number().int(),
  plans: z.array(z.string()),
  doorFeaturesOf: z.string(),
  discountable: z.boolean(),
  annual: z.literal(false),
  iconKey: z.string(),
});

/** A pricing-page cell: `kind` names the shape (the catalog's `Cell` type). */
export const CatalogCellSchema = z.object({ kind: z.string() }).catchall(z.unknown());

export const CatalogRowSchema = z.object({
  group: z.string(),
  label: z.string(),
  iconKey: z.string(),
  cells: z.record(z.string(), CatalogCellSchema),
  listed: z.boolean(),
});

export const CatalogGroupSchema = z.object({
  id: z.string(),
  label: z.string(),
  iconKey: z.string(),
});

const CatalogTermsSchema = z.object({
  overageCap: z.object({ default: z.literal('next_plan_price'), alertsPct: z.array(z.number()) }),
  discountClass: z.object({
    pct: z.number(),
    onPlan: z.literal(true),
    onAddons: z.literal(true),
    onExtras: z.literal(false),
    withAnnual: z.literal(false),
  }),
  hold: z.object({ months: z.number().int(), undoDays: z.number().int() }),
});

/** `GET /api/v1/catalog`: what the pricing page and checkout read. Sellable and listed rows only. */
export const PublicCatalogSchema = z.object({
  version: z.number().int(),
  currency: z.literal('USD'),
  plans: z.array(CatalogPlanSchema),
  addons: z.array(CatalogAddonSchema),
  eventPass: CatalogEventPassSchema,
  groups: z.array(CatalogGroupSchema),
  rows: z.array(CatalogRowSchema),
  terms: CatalogTermsSchema,
});

export const CatalogVersionSchema = z.object({
  version: z.number().int(),
  status: z.enum(['draft', 'published']),
  createdAt: TimestampSchema,
  publishedAt: TimestampSchema.nullable(),
});
export const CatalogVersionListSchema = pageOf(CatalogVersionSchema);

/** `GET /api/v1/platform/catalog/versions/{id}`: every row of one version, with the per-plan entitlement values. */
export const CatalogVersionDetailSchema = CatalogVersionSchema.extend({
  plans: z.array(CatalogPlanSchema.extend({ quoteFloorMinor: Minor })),
  planValues: z.record(z.string(), z.record(z.string(), z.unknown())),
  addons: z.array(CatalogAddonSchema),
  eventPass: CatalogEventPassSchema,
  groups: z.array(CatalogGroupSchema),
  rows: z.array(CatalogRowSchema),
  switches: z.record(z.string(), z.unknown()),
  terms: CatalogTermsSchema,
});

export const CatalogVersionParamSchema = z.object({ id: z.coerce.number().int().min(1) });
