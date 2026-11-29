import { z } from 'zod';
import { OrgIdSchema, TimestampSchema } from './common.ts';

export const AI_UNAVAILABLE_REASONS = [
  'no_key',
  'platform_off',
  'budget_paused',
  'org_off',
] as const;

export const AssistantStatusQuerySchema = z.object({ orgId: OrgIdSchema.optional() });

export const AssistantStatusSchema = z.object({
  available: z.boolean(),
  /** Why it is unavailable; null when it is available. */
  reason: z.enum(AI_UNAVAILABLE_REASONS).nullable(),
  credits: z.object({
    used: z.number().int().nonnegative(),
    /** The plan's monthly allowance; null when the plan has no row for it. */
    limit: z.number().int().nonnegative().nullable(),
    /** When the org's current period ends (ms), in the org's time zone. */
    resetsAt: TimestampSchema,
    timeZone: z.string(),
  }),
  /** The platform budget is spent. */
  paused: z.boolean(),
  /** Org banner: the platform budget is at 80% or more, or the org has no credits left. */
  banner: z.enum(['budget_low', 'credits_out']).nullable(),
});
export type AssistantStatus = z.infer<typeof AssistantStatusSchema>;

export const AI_BUDGET_THRESHOLDS = [50, 80, 95, 100] as const;

export const AssistantBudgetSchema = z.object({
  /** Platform month (`YYYY-MM`) the figures cover. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  /** Spend plus open reservations, in USD. */
  spentUsd: z.number().nonnegative(),
  budgetUsd: z.number().nonnegative(),
  /** Thresholds already fired this month. */
  thresholds: z.array(z.union([z.literal(50), z.literal(80), z.literal(95), z.literal(100)])),
  /** `ai.enabled` is false. */
  killed: z.boolean(),
  paused: z.boolean(),
});
export type AssistantBudget = z.infer<typeof AssistantBudgetSchema>;
