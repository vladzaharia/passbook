import { z } from 'zod';
import { IdSchema } from '../../shared/contracts/common.ts';

export const billingJobs = [
  /** Refreshes the one-customer-many-orgs findings. */
  z.object({
    kind: z.literal('billing.linkage'),
    /** When the pass began; findings not seen since then drop after the last slice. */
    since: z.number().int().optional(),
    /** The last org of the previous slice. */
    after: z.string().optional(),
  }),
  /** Sends the org's due provider calls in order, a few per message. */
  z.object({ kind: z.literal('billing.outbox'), orgId: z.string().min(1) }),
  /** Closes the org's oldest open billing period once it is due. */
  z.object({ kind: z.literal('billing.close'), orgId: z.string().min(1) }),
  /** Deletes a purged org's money rows once its seven years are over. */
  z.object({ kind: z.literal('billing.money_retention'), orgId: z.string().min(1) }),
  /** Applies one stored provider event to the refs. */
  z.object({ kind: z.literal('billing.inbound'), eventId: z.string().min(1) }),
] as const;

export const profileJobs = [
  z.strictObject({
    kind: z.literal('profile.refresh'),
    orgId: IdSchema,
    passId: IdSchema,
    decisionId: IdSchema,
    generation: z.number().int().positive().safe(),
  }),
  z.strictObject({ kind: z.literal('profile.first_use'), orgId: IdSchema, passId: IdSchema }),
] as const;
