import { z } from 'zod';
import { IdSchema } from './common.ts';

const guestCount = z.number().int().min(1).max(2);
export const GuestAllowanceQuerySchema = z.strictObject({ after: IdSchema.optional() });
export const GuestAllowanceRequestSchema = z.strictObject({
  passId: IdSchema,
  ownerGeneration: z.number().int().nonnegative(),
  eventRevision: z.number().int().nonnegative(),
  included: guestCount,
});
export type GuestAllowanceRequest = z.infer<typeof GuestAllowanceRequestSchema>;
export const GuestAllowanceSchema = z.strictObject({
  id: IdSchema,
  passId: IdSchema,
  included: guestCount,
  remaining: z.number().int().min(0).max(2),
});
export const GuestAllowancePageSchema = z.strictObject({
  arrivals: z.number().int().positive().nullable(),
  eventRevision: z.number().int().nonnegative(),
  rows: z
    .array(
      z.strictObject({
        passId: IdSchema,
        title: z.string(),
        ownerGeneration: z.number().int().nonnegative(),
        allowance: GuestAllowanceSchema.nullable(),
      }),
    )
    .max(30),
  next: IdSchema.nullable(),
});
export type GuestAllowancePage = z.infer<typeof GuestAllowancePageSchema>;
