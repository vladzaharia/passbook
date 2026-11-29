import { z } from 'zod';
import { OrgIdSchema, TimestampSchema } from './common.ts';

export const AI_UNAVAILABLE_REASONS = ['no_key', 'platform_off', 'org_off'] as const;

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
});
export type AssistantStatus = z.infer<typeof AssistantStatusSchema>;
