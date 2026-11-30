import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

export const OrgBillingParamsSchema = z.strictObject({ id: IdSchema });

const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const BillingSubscriptionSchema = z.object({
  id: z.string(),
  planId: z.string(),
  interval: z.enum(['month', 'year']),
  status: z.enum(['active', 'scheduled', 'ended']),
  catalogVersion: z.number().int(),
  changeKind: z.enum(['new', 'upgrade', 'downgrade', 'renewal', 'admin', 'auto_up']),
  startsAt: TimestampSchema,
  /** The start as a calendar date in the org's time zone. */
  startsOn: LocalDate,
  endsAt: TimestampSchema.nullable(),
  endsOn: LocalDate.nullable(),
});

export const BillingPurchaseSchema = z.object({
  id: z.string(),
  addonId: z.string(),
  quantity: z.number().int(),
  status: z.enum(['active', 'scheduled', 'ended', 'refunded']),
  renews: z.boolean(),
  startsAt: TimestampSchema,
  startsOn: LocalDate,
  endsAt: TimestampSchema.nullable(),
  endsOn: LocalDate.nullable(),
});

export const OrgBillingSchema = z.object({
  orgId: IdSchema,
  /** The paying org, shown only when it is this org: another org's id is not a tenant's to read. */
  payerOrgId: IdSchema.nullable(),
  billable: z.boolean(),
  /** The org's time zone: every `...On` date is read in it. */
  timeZone: z.string(),
  subscription: BillingSubscriptionSchema.nullable(),
  purchases: z.array(BillingPurchaseSchema),
});
export type OrgBillingDto = z.infer<typeof OrgBillingSchema>;

export const SetBillingPlanSchema = z.strictObject({
  plan: z.string().min(1).max(64),
  interval: z.enum(['month', 'year']),
  note: z.string().trim().max(500).optional(),
});
export type SetBillingPlanInput = z.output<typeof SetBillingPlanSchema>;
