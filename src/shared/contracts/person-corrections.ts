import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { BirthDateSchema } from './person-details.ts';

export const RequestCorrectionSchema = z.strictObject({ birthDate: BirthDateSchema });
export const CorrectionStateSchema = z.enum([
  'pending',
  'disputed',
  'approved',
  'rejected',
  'cancelled',
  'expired',
]);
export const CorrectionReceiptSchema = z.strictObject({
  caseId: IdSchema,
  state: CorrectionStateSchema,
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema,
});
export type CorrectionReceipt = z.infer<typeof CorrectionReceiptSchema>;
export const CurrentCorrectionSchema = z.strictObject({
  request: CorrectionReceiptSchema.nullable(),
});
export const ReviewerAssignmentSchema = z.strictObject({
  userId: IdSchema,
  action: z.enum(['designate', 'revoke']),
});
export const ReviewerReceiptSchema = z.strictObject({ active: z.boolean() });
export const ReviewSubjectSchema = z.strictObject({
  designation: z.enum(['unavailable', 'eligible', 'designated']),
  request: z
    .strictObject({
      caseId: IdSchema,
      revision: z.number().int().nonnegative(),
      state: z.enum(['pending', 'disputed']),
      expiresAt: TimestampSchema,
      reviewUntil: TimestampSchema,
    })
    .nullable(),
});
export type ReviewSubject = z.infer<typeof ReviewSubjectSchema>;

const subject = { expectedUserId: IdSchema, expectedRevision: z.number().int().nonnegative() };
export const CorrectionReviewSchema = z.discriminatedUnion('decision', [
  z.strictObject({ ...subject, decision: z.literal('reject') }),
  z.strictObject({ ...subject, decision: z.literal('dispute') }),
  z.strictObject({
    ...subject,
    decision: z.literal('approve'),
    observedDate: BirthDateSchema,
    source: z.enum(['passport', 'government_id', 'attended_review']),
    evidenceExpiresAt: TimestampSchema,
    holderMatched: z.literal(true),
    originalReviewed: z.literal(true),
  }),
]);
export type CorrectionReview = z.infer<typeof CorrectionReviewSchema>;
