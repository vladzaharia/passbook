import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { BirthDateSchema, FullNameSchema, PostalAddressSchema } from './person-details.ts';

// A staff screen never signs in as the customer or receives the source of a derived claim.
export const StaffOutputSchema = z.discriminatedUnion('output', [
  z.strictObject({ output: z.literal('full_name'), value: FullNameSchema }),
  z.strictObject({ output: z.literal('birth_date'), value: BirthDateSchema }),
  z.strictObject({ output: z.literal('age'), value: z.number().int().nonnegative() }),
  z.strictObject({
    output: z.literal('age_threshold'),
    threshold: z.number().int().min(0).max(120),
    value: z.literal(true),
  }),
  z.strictObject({
    output: z.literal('age_range'),
    value: z.enum(['under_18', '18_24', '25_34', '35_44', '45_54', '55_64', '65_plus']),
  }),
  z.strictObject({ output: z.literal('city'), value: PlainLineSchema(100) }),
  z.strictObject({ output: z.literal('address'), value: PostalAddressSchema }),
  z.strictObject({ output: z.literal('portrait'), version: IdSchema }),
]);
export type StaffOutput = z.infer<typeof StaffOutputSchema>;

export const ViewProfileSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('open') }),
  z.strictObject({ operation: z.literal('optional') }),
  z.strictObject({ operation: z.literal('optional_refresh'), receiptId: IdSchema }),
  z.strictObject({ operation: z.literal('refresh'), receiptId: IdSchema }),
  z.strictObject({ operation: z.literal('history'), receiptId: IdSchema }),
]);
export type ViewProfile = z.infer<typeof ViewProfileSchema>;
export const StaffProfileViewSchema = z.discriminatedUnion('step', [
  z.strictObject({
    step: z.literal('display'),
    receiptId: IdSchema,
    expiresAt: TimestampSchema,
    use: z.enum(['once', 'ongoing']),
    outputs: z.array(StaffOutputSchema).min(1).max(9),
    nameChanged: z.literal(true).optional(),
    earlierPortraits: z.array(IdSchema).min(1).max(3).optional(),
  }),
  z.strictObject({
    step: z.literal('history'),
    receiptId: IdSchema,
    previousName: FullNameSchema,
  }),
  z.strictObject({ step: z.literal('viewed') }),
  z.strictObject({ step: z.literal('unchanged') }),
  z.strictObject({ step: z.literal('desk') }),
]);
export type StaffProfileView = z.infer<typeof StaffProfileViewSchema>;
