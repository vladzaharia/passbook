import { z } from 'zod';
import type { RateLineKind } from '../billing/rate/types.ts';
import { BILLED_METERS } from '../catalog/types.ts';
import { CloseLineSchema } from './billing-statements.ts';
import { IdSchema, TimestampSchema } from './common.ts';

const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Plan = z.string().min(1).max(64);
const Interval = z.enum(['month', 'year']);

export const PlanChangeParamsSchema = z.strictObject({ id: IdSchema });

export const PlanChangeQuerySchema = z.strictObject({
  plan: Plan,
  interval: Interval,
  /** Add-ons to keep on a downgrade, comma separated; `id:2` keeps two. */
  keep: z.string().max(1000).optional(),
});

export const PlanChangeBodySchema = z.strictObject({
  plan: Plan,
  interval: Interval,
  /** Downgrade only: the add-ons to keep from the change on. */
  keepAddonIds: z.array(z.string().min(1).max(64)).max(64).optional(),
  /** Downgrade only: add-ons to keep with a quantity (managed IDs). An id in `keepAddonIds` alone keeps one. */
  keepAddons: z
    .array(
      z.strictObject({
        addonId: z.string().min(1).max(64),
        quantity: z.number().int().min(1).max(100),
      }),
    )
    .max(64)
    .optional(),
});
export type PlanChangeInput = z.output<typeof PlanChangeBodySchema>;

const LINE_KINDS = [
  'plan',
  'addon',
  'extra',
  'proration',
  'auto_up',
  'addon_included',
  'addon_mapped',
  'over_cap',
  'event_pass',
  'event_pass_extra',
  'credit',
  'credit_carry',
] as const satisfies readonly RateLineKind[];

const Line = z.object({
  kind: z.enum(LINE_KINDS),
  amountMinor: z.number().int(),
  plan: z.string().optional(),
  to: z.string().optional(),
  addonId: z.string().optional(),
  meter: z.enum(BILLED_METERS).optional(),
  quantity: z.number().int().optional(),
});

export const PlanChangePreviewSchema = z.object({
  /** `switch` is the same plan on the other interval. */
  kind: z.enum(['upgrade', 'downgrade', 'switch']),
  plan: z.string(),
  interval: Interval,
  /** When it takes effect, and as a date in the org's zone. */
  effectiveAt: TimestampSchema,
  effectiveOn: LocalDate,
  timeZone: z.string(),
  lines: z.array(Line),
  totalMinor: z.number().int(),
  deltaMinor: z.number().int(),
  prorationMinor: z.number().int(),
  /** The add-ons the new plan includes: they end, and the remaining days come back. */
  ends: z.array(z.object({ addonId: z.string(), creditMinor: z.number().int() })),
  /** Downgrade: features in use that the lower plan sells as add-ons. */
  keep: z.array(
    z.object({
      addonId: z.string(),
      inUse: z.number().int(),
      /** What it keeps when ticked, and what the org needs when not. */
      quantity: z.number().int(),
      priceMinor: z.number().int(),
      requires: z.array(z.string()),
      ticked: z.boolean(),
    }),
  ),
  allowances: z.array(
    z.object({
      meter: z.enum(BILLED_METERS),
      from: z.number().int().nullable(),
      to: z.number().int().nullable(),
    }),
  ),
  holdEnds: LocalDate.nullable(),
  /** Annual to monthly: the unused prepayment, pro rata by local days. */
  annualCreditMinor: z.number().int(),
  /** Monthly to annual upgrade: the annual fee the next close bills, and the day it opens the term. */
  annualFee: z.object({ amountMinor: z.number().int(), on: LocalDate }).optional(),
});
export type PlanChangePreviewDto = z.infer<typeof PlanChangePreviewSchema>;

export const PlanChangeResultSchema = z.object({
  kind: z.enum(['upgrade', 'downgrade', 'switch']),
  /** `applied` took effect now; `scheduled` waits for `effectiveAt`. */
  state: z.enum(['applied', 'scheduled']),
  subscriptionId: z.string(),
  effectiveAt: TimestampSchema,
  effectiveOn: LocalDate,
  preview: PlanChangePreviewSchema,
});
export type PlanChangeResultDto = z.infer<typeof PlanChangeResultSchema>;

export const UndoResultSchema = z.object({
  /** The subscription that is active again. */
  subscriptionId: z.string(),
  restoredAddonIds: z.array(z.string()),
});
export type UndoResultDto = z.infer<typeof UndoResultSchema>;

export const ScheduledChangeResultSchema = z.object({ removed: z.boolean() });

export const CloseBillingResultSchema = z.object({
  closedAt: TimestampSchema,
  /** The final statement as rated: the lines and what is due. */
  finalStatement: z.object({
    lines: z.array(CloseLineSchema),
    totalMinor: z.number().int(),
    period: z.string(),
  }),
});
export type CloseBillingResultDto = z.infer<typeof CloseBillingResultSchema>;
