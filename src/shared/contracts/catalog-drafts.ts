import { z } from 'zod';
import {
  CatalogCellSchema,
  CatalogMeterSchema,
  CatalogPlanSchema,
  CatalogVersionDetailSchema,
} from './catalog.ts';

const PlanPatch = CatalogPlanSchema.pick({
  name: true,
  monthlyMinor: true,
  annualMinor: true,
  sellable: true,
  quoted: true,
  billable: true,
  iconKey: true,
})
  .extend({ quoteFloorMinor: z.number().int().nullable() })
  .partial()
  .strict();

const AddonPatch = z
  .object({
    name: z.string().min(1),
    sellable: z.boolean(),
    listed: z.boolean(),
    discountable: z.boolean(),
    includedFrom: z.string().nullable(),
    /** Per-plan price; null removes the plan's price. */
    plans: z.record(z.string(), z.object({ priceMinor: z.number().int() }).nullable()),
  })
  .partial()
  .strict();

const RowPatch = z
  .object({
    ord: z.number().int().min(0),
    label: z.string().min(1).optional(),
    listed: z.boolean().optional(),
    cells: z.record(z.string(), CatalogCellSchema).optional(),
  })
  .strict();

/** What a draft edit may change. Each key is merged into the draft: only the named plans, add-ons, rows and keys change. */
export const CatalogPatchSchema = z
  .object({
    plans: z.record(z.string(), PlanPatch),
    /**
     * Per plan, per entitlement key, the value to set. It must parse for the key's kind; `null` is the value
     * null, which is "No limit" for a limit and invalid for any other kind. To drop a value, use `removeValues`.
     */
    planValues: z.record(z.string(), z.record(z.string(), z.unknown())),
    /** Per plan, the entitlement keys whose value is removed (the plan then has none). */
    removeValues: z.record(z.string(), z.array(z.string())),
    /** Per plan, per meter; null removes the meter's terms. */
    meters: z.record(z.string(), z.record(z.string(), CatalogMeterSchema.nullable())),
    addons: z.record(z.string(), AddonPatch),
    /** Rows are addressed by `ord`, their position in the detail. */
    rows: z.array(RowPatch),
    switches: z.record(z.string(), z.unknown()),
  })
  .partial()
  .strict();

/** A draft with the `etag` an edit must send back in `If-Match`. */
export const CatalogDraftSchema = CatalogVersionDetailSchema.extend({ etag: z.string() });

export const CatalogViolationSchema = z.object({
  rule: z.string(),
  severity: z.enum(['error', 'warning']),
  message: z.string(),
});

export const CatalogValidationSchema = z.object({
  version: z.number().int(),
  /** False when any violation is an error; only errors block a publish. */
  valid: z.boolean(),
  violations: z.array(CatalogViolationSchema),
});

export const CatalogDiffQuerySchema = z.object({ against: z.literal('current') });

export const CatalogChangeSchema = z.object({
  /** Dotted path to the cell, e.g. `plans.starter.monthlyMinor`. */
  path: z.string(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
});

export const CatalogDiffSchema = z.object({
  version: z.number().int(),
  /** The latest published version it is compared with. */
  against: z.number().int(),
  changes: z.array(CatalogChangeSchema),
});

/** The `code` of each entry in `issues` on a draft PATCH 422; `path` is an RFC 6901 pointer from the patch body root. */
export const CATALOG_PATCH_ISSUE_CODES = [
  'unknown_key',
  'null_not_allowed',
  'invalid_value',
  'set_and_removed',
  'unknown',
] as const;
export type CatalogPatchIssueCode = (typeof CATALOG_PATCH_ISSUE_CODES)[number];
