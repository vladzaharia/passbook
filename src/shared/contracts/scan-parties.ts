import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import { UuidV7Schema } from './scan-base.ts';
import { ScanCountsSchema } from './scan-counts.ts';

const guestCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const GuestCodeSchema = z.strictObject({ code: guestCode });
export const GuestInvitationSchema = z.strictObject({
  id: IdSchema,
  code: guestCode,
  expiresAt: TimestampSchema,
});
export const GuestStatusSchema = z.strictObject({ id: IdSchema });
export const GuestResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('waiting') }),
  z.strictObject({
    status: z.literal('approved'),
    approvalId: IdSchema,
    expiresAt: TimestampSchema,
  }),
]);
const partyFields = {
  scopeId: IdSchema,
  scannerId: IdSchema,
  sessionId: IdSchema,
  passId: IdSchema,
  operationKey: UuidV7Schema,
  expectedUserId: IdSchema,
};
export const GuestInviteSchema = z.strictObject({
  ...partyFields,
  slot: z.union([z.literal(1), z.literal(2)]).optional(),
});
export const GuestOptionsSchema = z
  .array(
    z.strictObject({
      event: z.string(),
      device: z.string(),
      title: z.string(),
      scopeId: IdSchema,
      scannerId: IdSchema,
      sessionId: IdSchema,
      passId: IdSchema,
      operationKey: UuidV7Schema,
    }),
  )
  .max(30);
export type GuestInvite = z.infer<typeof GuestInviteSchema>;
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
  z.strictObject({ ...partyFields, role: z.literal('guest'), code: guestCode }),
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
  continuation: IdSchema.optional(),
  input: z.union([
    z.strictObject({ code: z.string().min(1).max(1024), method: z.enum(['camera', 'wedge']) }),
    z.strictObject({ tag: TagReadSchema, method: z.literal('nfc') }),
  ]),
  actionId: z.literal('check_in'),
});
export type AdmissionParty = z.infer<typeof AdmissionPartySchema>;

export const PartyOptionsSchema = z.array(
  z.strictObject({
    event: z.string(),
    device: z.string(),
    title: z.string(),
    maxGuests: z.number().int().min(1).max(2),
    maxIncluded: z.number().int().min(0).max(2),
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
  /** A replay confirms the receipt without publishing a new attendance reading. */
  counts: ScanCountsSchema.nullable(),
  admitted: z.number().int().min(2).max(3),
  replay: z.boolean(),
});
