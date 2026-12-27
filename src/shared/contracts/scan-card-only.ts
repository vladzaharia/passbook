import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { TagUidSchema } from './nfc-tag-read.ts';
import { UuidV7Schema } from './scan-base.ts';
import { PresentationReferenceSchema } from './scan-credentials.ts';

// A Test employee may enter only synthetic choices. Real names and locations cannot be submitted.
export const CardOutputs = z.enum(['full_name', 'age_range', 'city']);
export const CardValuesSchema = z.strictObject({
  full_name: z.enum(['Sample A', 'Sample B', 'Sample C']).optional(),
  age_range: z
    .enum(['under_18', '18_24', '25_34', '35_44', '45_54', '55_64', '65_plus'])
    .optional(),
  city: z.enum(['Example City', 'Sample Town', 'Demo Bay']).optional(),
});
const evidence = z.discriminatedUnion('kind', [
  PresentationReferenceSchema.extend({ kind: z.literal('sun') }),
  z.strictObject({ kind: z.literal('basic'), uid: TagUidSchema }),
]);
export const CardOnlyInputSchema = z.strictObject({
  caseId: IdSchema,
  presentationId: IdSchema,
  expectedRevision: z.number().int().positive(),
  evidence,
  idempotencyKey: UuidV7Schema,
});
export const CardOnlyNoticeSchema = z.strictObject({
  caseId: IdSchema,
  presentation: IdSchema,
  recipient: PlainLineSchema(80),
  purpose: z.literal('day_pass_eligibility'),
  outputs: z.array(CardOutputs).min(1).max(3),
  hint: z.string().regex(/^[0-9A-F]{4}$/),
  expiresAt: TimestampSchema,
  revision: z.number().int().positive(),
  existing: z.boolean().optional(),
  reviewUntil: TimestampSchema.optional(),
});
export const CardOnlySaveSchema = CardOnlyInputSchema.extend({
  presentation: IdSchema,
  values: CardValuesSchema,
  volunteered: z.literal(true),
});
export const CardOnlyResultSchema = z.strictObject({
  step: z.literal('continue'),
  continuation: IdSchema,
});
export const CardOnlyViewSchema = CardOnlyInputSchema.extend({ presentation: IdSchema });
export const CardOnlyDisplaySchema = z.discriminatedUnion('step', [
  z.strictObject({
    step: z.literal('display'),
    receiptId: IdSchema,
    expiresAt: TimestampSchema,
    values: CardValuesSchema,
  }),
  z.strictObject({ step: z.literal('viewed') }),
]);
export const CardOnlyOutcomeSchema = z.strictObject({
  receiptId: IdSchema,
  outcome: z.enum(['matched', 'mismatch']),
  idempotencyKey: UuidV7Schema,
});
export const CardOnlyOutcomeResultSchema = z.discriminatedUnion('step', [
  CardOnlyResultSchema,
  z.strictObject({ step: z.literal('desk') }),
]);
export type CardOnlyInput = z.infer<typeof CardOnlyInputSchema>;
export type CardOnlyNotice = z.infer<typeof CardOnlyNoticeSchema>;
export type CardOnlySave = z.infer<typeof CardOnlySaveSchema>;
export type CardOnlyView = z.infer<typeof CardOnlyViewSchema>;
export type CardOnlyOutcome = z.infer<typeof CardOnlyOutcomeSchema>;
export type CardValues = z.infer<typeof CardValuesSchema>;
export type CardOutput = z.infer<typeof CardOutputs>;
