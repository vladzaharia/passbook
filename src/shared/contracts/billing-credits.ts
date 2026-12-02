import { z } from 'zod';
import { IdSchema, PageQuerySchema, pageOf, TimestampSchema } from './common.ts';

export const BillingCreditParamsSchema = z.strictObject({ id: IdSchema });

export const BillingCreditReasonSchema = z.enum([
  'goodwill',
  'service',
  'migration',
  'promotion',
  'correction',
  'other',
]);

export const BillingCreditCreateSchema = z.strictObject({
  amountMinor: z
    .number()
    .int()
    .min(1)
    .max(10_000_000)
    .describe('Amount in cents, at most $100,000.'),
  currency: z.literal('usd'),
  reason: BillingCreditReasonSchema,
  note: z.string().trim().min(1).max(500).describe('Platform-internal. Never shown to the org.'),
  expiresAt: TimestampSchema.nullable().describe(
    'When the credit lapses: 24 hours to 5 years from now, or null for never.',
  ),
});

export const BillingCreditSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  amountMinor: z.number().int(),
  remainingMinor: z.number().int(),
  currency: z.literal('usd'),
  reason: BillingCreditReasonSchema,
  note: z.string(),
  expiresAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
  createdBy: z.object({ kind: z.enum(['user', 'api_key']), id: z.string() }),
  revokedAt: TimestampSchema.nullable(),
});

export const BillingCreditListQuerySchema = PageQuerySchema.extend({
  cursor: z
    .string()
    .regex(/^\d{1,16}_[A-Za-z0-9-]{1,64}$/, 'Not a cursor from this list.')
    .optional(),
});
export const BillingCreditListSchema = pageOf(BillingCreditSchema);

export type BillingCreditCreateInput = z.infer<typeof BillingCreditCreateSchema>;
export type BillingCreditDto = z.infer<typeof BillingCreditSchema>;
export type BillingCreditListDto = z.infer<typeof BillingCreditListSchema>;
