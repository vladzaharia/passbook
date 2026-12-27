import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { UuidV7Schema } from './scan-base.ts';

const locator = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const DeskChallengeSchema = z.strictObject({
  idempotencyKey: UuidV7Schema,
  actionId: z.string().min(1).max(32),
  admissionOperationKey: UuidV7Schema,
});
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
  idempotencyKey: UuidV7Schema,
});
export const DeskCaseSchema = z.strictObject({
  caseId: IdSchema,
  presentationId: IdSchema,
  revision: z.number().int().positive(),
  expiresAt: TimestampSchema,
  choices: z.array(z.enum(['reset', 'skip'])),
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
  revision: z.number().int().nonnegative(),
});
export const UpdateDeskPermissionsSchema = DeskPermissionsSchema;
