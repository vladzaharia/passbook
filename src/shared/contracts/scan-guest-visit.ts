import { z } from 'zod';
import { IdSchema } from './common.ts';
import { UuidV7Schema } from './scan-base.ts';

export const IncludedGuestsQuerySchema = z.strictObject({ passId: IdSchema });
export const IncludedGuestsSchema = z
  .array(
    z.strictObject({
      unitId: IdSchema,
      visitId: IdSchema,
      number: z.union([z.literal(1), z.literal(2)]),
      inside: z.boolean(),
      canReturn: z.boolean(),
    }),
  )
  .max(2);
export const GuestVisitSchema = z.strictObject({
  unitId: IdSchema,
  visitId: IdSchema,
  direction: z.enum(['out', 'in']),
  confirmed: z.literal(true),
  idempotencyKey: UuidV7Schema,
});
export const GuestVisitReceiptSchema = z.strictObject({
  receiptId: IdSchema,
  replay: z.boolean(),
});
export type IncludedGuest = z.infer<typeof IncludedGuestsSchema>[number];
export type GuestVisit = z.infer<typeof GuestVisitSchema>;
