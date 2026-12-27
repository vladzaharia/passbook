import { z } from 'zod';
import { IdSchema } from './common.ts';

export const GuestTicketQuerySchema = z.strictObject({ cursor: IdSchema.optional() });
const pass = {
  passId: IdSchema,
  ownerGeneration: z.number().int().nonnegative(),
};
const eventRevision = z.number().int().nonnegative();
export const GuestTicketRequestSchema = z.strictObject({ ...pass, eventRevision });
export type GuestTicketRequest = z.infer<typeof GuestTicketRequestSchema>;
export const GuestTicketSchema = z.strictObject({ ...pass, assigned: z.literal(true) });
export const GuestTicketPageSchema = z.strictObject({
  eventRevision,
  items: z.array(z.strictObject({ ...pass, assigned: z.boolean() })).max(30),
  nextCursor: IdSchema.nullable(),
});
export type GuestTicketPage = z.infer<typeof GuestTicketPageSchema>;
