import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { ProfileSharingPolicySchema } from './profile-sharing.ts';
import { UuidV7Schema } from './scan-base.ts';
import { PresentationReferenceSchema } from './scan-credentials.ts';

const locator = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const DeskChallengeSchema = z
  .strictObject({
    selectedPassId: IdSchema.optional(),
    approval: z.strictObject({ overrideId: IdSchema }).optional(),
    idempotencyKey: UuidV7Schema,
    actionId: z.string().min(1).max(32),
    admissionOperationKey: UuidV7Schema,
  })
  .refine(
    (c) => !!c.approval !== !!c.selectedPassId,
    'Select a pass or present a manager approval.',
  );
export const DeskChallengeResultSchema = z.strictObject({
  challengeId: IdSchema,
  locator,
  expiresAt: TimestampSchema,
});
export const DeskPreviewSchema = z.strictObject({ locator });
export const DeskPreviewResultSchema = z.strictObject({
  challengeId: IdSchema,
  device: PlainLineSchema(120),
  site: PlainLineSchema(120),
  expiresAt: TimestampSchema,
  requestRevision: z.number().int().positive(),
  noticeDigest: z.string().min(1).max(128),
});
export const DeskAuthorizeSchema = z.strictObject({
  locator,
  challengeId: IdSchema,
  expectedRevision: z.number().int().positive(),
  noticeDigest: z.string().min(1).max(128),
});
export const DeskAuthorizeResultSchema = z.strictObject({
  ok: z.literal(true),
  expiresAt: TimestampSchema,
});
export const DeskChallengeCancelSchema = z.strictObject({
  challengeId: IdSchema,
  idempotencyKey: UuidV7Schema,
});
export const DeskChallengeCancelledSchema = z.strictObject({ cancelled: z.literal(true) });
export const DeskOpenSchema = z.strictObject({
  challengeId: IdSchema,
  approval: z.strictObject({ overrideId: IdSchema }).optional(),
  idempotencyKey: UuidV7Schema,
});
export const DeskCaseSchema = z.strictObject({
  caseId: IdSchema,
  presentationId: IdSchema,
  revision: z.number().int().positive(),
  expiresAt: TimestampSchema,
  choices: z.array(z.enum(['reset', 'skip', 'card'])),
});
export const DeskReceiptResultSchema = z.strictObject({
  state: z.enum(['open', 'resolved', 'cancelled']),
  revision: z.number().int().positive(),
});
export const DeskReceiptSchema = z.strictObject({
  receiptFor: UuidV7Schema,
  idempotencyKey: UuidV7Schema,
});
export const DeskCancelledSchema = z.strictObject({
  caseId: IdSchema,
  state: z.literal('cancelled'),
  revision: z.number().int().positive(),
});
export const DeskCancelSchema = z.strictObject({
  caseId: IdSchema,
  presentationId: IdSchema,
  expectedRevision: z.number().int().positive(),
  idempotencyKey: UuidV7Schema,
});
export type DeskChallenge = z.infer<typeof DeskChallengeSchema>;
export type DeskAuthorize = z.infer<typeof DeskAuthorizeSchema>;
export type DeskOpen = z.infer<typeof DeskOpenSchema>;
export const DeskPermissionsSchema = z.strictObject({
  mayOpen: z.boolean(),
  mayReset: z.boolean(),
  maySkip: z.boolean(),
  mayCard: z.boolean().optional(),
  revision: z.number().int().nonnegative(),
});
export const UpdateDeskPermissionsSchema = DeskPermissionsSchema;
export const DeskResolveSchema = z.strictObject({
  caseId: IdSchema,
  presentationId: IdSchema,
  expectedRevision: z.number().int().positive(),
  idempotencyKey: UuidV7Schema,
  choice: z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('reset'), reason: z.literal('reconsider') }),
    z.strictObject({ action: z.literal('skip'), reason: z.literal('checked_in_person') }),
  ]),
});
export const DeskResolveResultSchema = z.discriminatedUnion('step', [
  z.strictObject({
    caseId: IdSchema,
    revision: z.number().int().positive(),
    step: z.literal('reopen'),
    invitationId: IdSchema,
  }),
  z.strictObject({
    caseId: IdSchema,
    revision: z.number().int().positive(),
    step: z.literal('continue'),
    continuation: IdSchema,
  }),
  z.strictObject({
    caseId: IdSchema,
    revision: z.number().int().positive(),
    step: z.literal('closed'),
  }),
]);
export type DeskResolve = z.infer<typeof DeskResolveSchema>;

export const ProfileResetApprovalSchema = z.strictObject({
  invitationId: IdSchema,
  expectedRevision: z.number().int().positive(),
  noticeDigest: z.string().min(1).max(128),
});
export type ProfileResetApproval = z.infer<typeof ProfileResetApprovalSchema>;
export const ProfileResetPreviewSchema = z.strictObject({
  invitationId: IdSchema,
  expiresAt: TimestampSchema,
  revision: z.number().int().positive(),
  noticeDigest: z.string(),
  policy: ProfileSharingPolicySchema,
  fields: z.array(
    z.strictObject({
      output: z.string(),
      available: z.boolean(),
      assurance: z.enum(['self', 'endpoint', 'verified']).nullable(),
    }),
  ),
});
export const ProfileResetReceiptSchema = z.strictObject({
  approvalId: IdSchema,
  expiresAt: TimestampSchema,
});
export const DeskResetViewSchema = z.strictObject({ invitationId: IdSchema });
export const DeskResetOutcomeSchema = z.strictObject({
  invitationId: IdSchema,
  receiptId: IdSchema,
  outcome: z.enum(['matched', 'mismatch']),
  idempotencyKey: UuidV7Schema,
});
export const DeskResetOutcomeResultSchema = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('continue'), continuation: IdSchema }),
  z.strictObject({ step: z.literal('desk') }),
]);
export type DeskResetOutcome = z.infer<typeof DeskResetOutcomeSchema>;

export const DeskResetCancelSchema = z.strictObject({ invitationId: IdSchema });

export const DeskResetTargetSchema = PresentationReferenceSchema.extend({
  actionId: z.string().min(1).max(32),
  idempotencyKey: UuidV7Schema,
});
export const DeskResetTargetResultSchema = z.strictObject({
  invitationId: IdSchema,
  actionId: z
    .string()
    .min(1)
    .max(32)
    .refine((value) => value !== 'auto'),
});
