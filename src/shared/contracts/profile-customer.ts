import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { ProfileDecisionInputSchema, ProfileDecisionNoticeSchema } from './profile-decision.ts';

const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const CustomerReviewCommandSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('handoff'), termsDigest: opaque }),
  z.strictObject({ operation: z.literal('decline'), termsDigest: opaque }),
  z.strictObject({ operation: z.literal('cancel') }),
]);
export type CustomerReviewCommand = z.infer<typeof CustomerReviewCommandSchema>;
export const CustomerReviewResultSchema = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('stopped') }),
  z.strictObject({ step: z.literal('private'), locator: opaque, expiresAt: TimestampSchema }),
]);
export type CustomerReviewResult = z.infer<typeof CustomerReviewResultSchema>;
export const CustomerReturnSchema = z.strictObject({ locator: opaque });
export const CustomerVisitNoticeSchema = z.strictObject({
  passId: IdSchema,
  templateName: PlainLineSchema(200),
  device: PlainLineSchema(120),
  staffedDesk: z.literal(true).optional(),
  site: PlainLineSchema(120),
  expiresAt: TimestampSchema,
  notice: ProfileDecisionNoticeSchema,
});
export type CustomerVisitNotice = z.infer<typeof CustomerVisitNoticeSchema>;
export const CustomerChoiceSchema = ProfileDecisionInputSchema.extend({
  locator: opaque,
  staffedDesk: z.literal(true).optional(),
  operation: z.enum(['accept', 'decline']),
});
export type CustomerChoice = z.infer<typeof CustomerChoiceSchema>;
