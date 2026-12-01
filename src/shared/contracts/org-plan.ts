import { z } from 'zod';
import { API_KEY_RATE_TIERS } from './api-keys.ts';
import { CatalogMeterSchema } from './catalog.ts';
import { IdSchema } from './common.ts';
import { EntitlementKeySchema } from './entitlements.ts';

/** What a plan page lists as a feature: the plan's flags and levels, and the channels the org can use. */
export const PLAN_FEATURE_KEYS = [
  'apple',
  'wallet.google',
  'wallet.samsung',
  'print',
  'nfc',
  'api',
  'webhooks',
  'templates.uploads',
  'identity.managed',
] as const;
export const PlanFeatureKeySchema = z.enum(PLAN_FEATURE_KEYS);
export type PlanFeatureKey = z.infer<typeof PlanFeatureKeySchema>;

export const OrgPlanParamsSchema = z.strictObject({ id: IdSchema });

export const OrgPlanSchema = z.object({
  orgId: IdSchema,
  /** The plan id; null when the organization has no plan row. */
  preset: z.string().nullable(),
  label: z.string().nullable(),
  /** Every limit the plan sets above 0, in registry order. `used` is null where no count is kept. */
  limits: z.array(
    z.object({
      key: EntitlementKeySchema,
      limit: z.number().int().min(0).nullable().describe('Null is no limit.'),
      used: z.number().int().min(0).nullable(),
    }),
  ),
  /** Limits counted per usage period: what the period holds so far and when it resets. Each key is also in `limits`. */
  meters: z.array(
    z.object({
      key: EntitlementKeySchema,
      meter: z.enum(['passes_issued', 'emails', 'ai_credits']),
      limit: z.number().int().min(0).nullable().describe('Null is no limit.'),
      used: z.number().int().min(0),
      period: z.string().describe('The usage period, YYYY-MM.'),
      resetsAt: z.number().int().describe('When the period ends, in ms.'),
    }),
  ),
  /** What the organization can use now: the plan's, minus anything PassBook has switched off. */
  features: z.array(
    z.object({
      key: PlanFeatureKeySchema,
      level: z.string().nullable().describe('The level, for a feature that has them.'),
    }),
  ),
  /** The smallest PassBook footer the plan allows: full, quiet or none. */
  footer: z.enum(['full', 'quiet', 'none']),
  /** The fastest tier a key may hold (`api.rateTier`); null when the plan sets none, which allows t600. */
  rateTier: z.enum(API_KEY_RATE_TIERS).nullable(),
  /** The active subscription with the terms of the catalog version it was sold on; null when there is none. */
  subscription: z
    .object({
      planId: z.string(),
      interval: z.enum(['month', 'year']),
      catalogVersion: z.number().int(),
      startsOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .describe('The start day in the org zone.'),
      priceMinor: z
        .number()
        .int()
        .nullable()
        .describe('Price for the interval in that version; null for an unpriced plan.'),
      meters: z
        .record(z.string(), CatalogMeterSchema)
        .nullable()
        .describe('Meter terms of the plan in that version; null for an unbilled plan.'),
    })
    .nullable(),
});
export type OrgPlanDto = z.infer<typeof OrgPlanSchema>;
