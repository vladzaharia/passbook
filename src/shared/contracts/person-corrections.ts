import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { BirthDateSchema, FullNameSchema, PostalAddressSchema } from './person-details.ts';
import { ProfileETagSchema } from './person-profile.ts';

const CorrectionFieldSchema = z.enum(['birth_date', 'full_name', 'address', 'mailing_address']);
const ImportFieldSchema = CorrectionFieldSchema.exclude(['birth_date']);
export type ImportField = z.infer<typeof ImportFieldSchema>;
export type CorrectionField = z.infer<typeof CorrectionFieldSchema>;
const distinct = (names: string[]) => new Set(names).size === names.length;
const fields = z.array(CorrectionFieldSchema).min(1).max(4).refine(distinct).optional();

export function correctionFields(item: {
  fields?: CorrectionField[] | undefined;
}): CorrectionField[] {
  return item.fields ?? ['birth_date'];
}

export const RequestCorrectionSchema = z
  .strictObject({
    birthDate: BirthDateSchema.optional(),
    importFields: z.array(ImportFieldSchema).min(1).max(3).refine(distinct).optional(),
  })
  .refine((r) => !!r.birthDate || !!r.importFields, 'Choose a detail to review.');
export type RequestCorrection = z.infer<typeof RequestCorrectionSchema>;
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
  fields,
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema,
});
export type CorrectionReceipt = z.infer<typeof CorrectionReceiptSchema>;
export const CurrentCorrectionSchema = z.strictObject({
  etag: ProfileETagSchema,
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
      fields,
    })
    .nullable(),
});
export type ReviewSubject = z.infer<typeof ReviewSubjectSchema>;

const subject = { expectedUserId: IdSchema, expectedRevision: z.number().int().nonnegative() };
export const CorrectionReviewSchema = z
  .discriminatedUnion('decision', [
    z.strictObject({ ...subject, decision: z.literal('reject') }),
    z.strictObject({ ...subject, decision: z.literal('dispute') }),
    z.strictObject({
      ...subject,
      decision: z.literal('approve'),
      observedDate: BirthDateSchema.optional(),
      observedFullName: FullNameSchema.optional(),
      observedAddress: PostalAddressSchema.optional(),
      observedMailingAddress: PostalAddressSchema.optional(),
      source: z.enum(['passport', 'government_id', 'attended_review']),
      evidenceExpiresAt: TimestampSchema,
      holderMatched: z.literal(true),
      originalReviewed: z.literal(true),
    }),
  ])
  .refine((r) => {
    if (r.decision !== 'approve') return true;
    const importing = r.observedFullName || r.observedAddress || r.observedMailingAddress;
    return importing ? r.source !== 'attended_review' : !!r.observedDate;
  }, 'Review the requested details on the original document.');
export type CorrectionReview = z.infer<typeof CorrectionReviewSchema>;
