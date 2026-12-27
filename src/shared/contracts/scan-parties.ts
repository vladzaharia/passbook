import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { UuidV7Schema } from './scan-base.ts';

const partyFields = {
  scopeId: IdSchema,
  scannerId: IdSchema,
  sessionId: IdSchema,
  passId: IdSchema,
  operationKey: UuidV7Schema,
  expectedUserId: IdSchema,
};
export const AdmissionPreviewSchema = z.discriminatedUnion('role', [
  z
    .strictObject({
      ...partyFields,
      role: z.literal('member'),
      included: z.number().int().min(0).max(2),
      guestApprovals: z.array(IdSchema).max(2),
    })
    .refine(
      (p) => p.included + p.guestApprovals.length >= 1 && p.included + p.guestApprovals.length <= 2,
    ),
  z.strictObject({ ...partyFields, role: z.literal('guest') }),
]);
export type AdmissionPreview = z.infer<typeof AdmissionPreviewSchema>;

export const AdmissionConfirmationSchema = z.strictObject({
  selection: AdmissionPreviewSchema,
  digest: z.string().min(32).max(128),
});
export const AdmissionPreviewResultSchema = z.strictObject({
  event: z.string(),
  device: z.string(),
  role: z.enum(['member', 'guest']),
  entrants: z.number().int().min(1).max(3),
  included: z.number().int().min(0).max(2),
  remaining: z.number().int().min(0).nullable(),
  digest: z.string(),
});
export const AdmissionApprovalSchema = z.strictObject({
  id: IdSchema,
  expiresAt: TimestampSchema,
});
export const AdmissionPartySchema = z.strictObject({
  approvalId: IdSchema,
  idempotencyKey: UuidV7Schema,
  input: z.strictObject({ code: z.string().min(1).max(1024), method: z.enum(['camera', 'wedge']) }),
  actionId: z.literal('check_in'),
});
export type AdmissionParty = z.infer<typeof AdmissionPartySchema>;

export const PartyOptionsSchema = z.array(
  z.strictObject({
    event: z.string(),
    device: z.string(),
    title: z.string(),
    maxGuests: z.number().int().min(1).max(2),
    scopeId: IdSchema,
    scannerId: IdSchema,
    sessionId: IdSchema,
    passId: IdSchema,
    operationKey: UuidV7Schema,
  }),
);
export const PartyReviewSchema = z.strictObject({
  approvalId: IdSchema,
  idempotencyKey: UuidV7Schema,
  admitted: z.number().int().min(2).max(3),
  included: z.number().int().min(0).max(2),
});
export const PartyResultSchema = z.strictObject({
  receiptId: IdSchema,
  admitted: z.number().int().min(2).max(3),
  replay: z.boolean(),
});
