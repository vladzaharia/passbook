import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

export { OrgBillingParamsSchema as OverlayParamsSchema } from './billing-accounts.ts';

const Count = z.number().int().nonnegative();

const MeterTermsSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('hard'), included: Count }),
  z.strictObject({
    kind: z.literal('blocks'),
    included: Count,
    blockSize: z.number().int().positive(),
    blockMinor: Count,
  }),
  z.strictObject({ kind: z.literal('review'), upTo: Count }),
  z.strictObject({ kind: z.literal('agreed') }),
]);

/** The negotiated terms of an Enterprise custom plan (AD7), in integer minor units. */
export const OverlayTermsSchema = z.strictObject({
  interval: z.enum(['month', 'year']),
  /** Price per interval. */
  priceMinor: Count,
  termMonths: z.number().int().min(1).max(120),
  netDays: z.number().int().min(0).max(120),
  meters: z.strictObject({
    live_passes: MeterTermsSchema,
    passes_issued: MeterTermsSchema,
    emails: MeterTermsSchema,
    pass_updates: MeterTermsSchema,
    scans: MeterTermsSchema,
    api_calls: MeterTermsSchema,
    webhook_deliveries: MeterTermsSchema,
  }),
  includedAddons: z
    .array(
      z.strictObject({ addonId: z.string().min(1).max(64), quantity: z.number().int().min(1) }),
    )
    .max(50),
  /** Raises over the enterprise preset, by entitlement key. */
  values: z.record(z.string().min(1).max(80), z.union([z.number(), z.string()])),
  contract: z.strictObject({
    uptimePct: z.number().min(0).max(100).nullable(),
    credits: z
      .array(
        z.strictObject({
          belowPct: z.number().min(0).max(100),
          creditPct: z.number().min(0).max(100),
        }),
      )
      .max(10),
    namedContact: z.boolean(),
  }),
});
export type OverlayTerms = z.infer<typeof OverlayTermsSchema>;

export const AcceptOverlaySchema = z.strictObject({
  terms: OverlayTermsSchema,
  /** Required below the plan floor. */
  note: z.string().trim().min(1).max(500).optional(),
});
export type AcceptOverlayInput = z.infer<typeof AcceptOverlaySchema>;

export const OverlaySchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  catalogVersion: z.number().int(),
  basePlan: z.literal('enterprise'),
  subscriptionId: IdSchema,
  terms: OverlayTermsSchema,
  note: z.string().nullable(),
  acceptedAt: TimestampSchema,
});
export type OverlayDto = z.infer<typeof OverlaySchema>;

/** The answer to an accept. Entitlement values reach the org at the next minute projection, not in this call. */
export const AcceptedOverlaySchema = OverlaySchema.extend({ projection: z.literal('pending') });
export type AcceptedOverlayDto = z.infer<typeof AcceptedOverlaySchema>;
