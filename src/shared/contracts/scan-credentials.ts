import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import { UuidV7Schema } from './scan-base.ts';

const proofToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const PresentationReferenceSchema = z.strictObject({ presentation: proofToken });
export const PresentationOperationSchema = z.strictObject({ idempotencyKey: UuidV7Schema });
export const PresentationIntentRequestSchema = PresentationOperationSchema.extend({
  actionId: z.string().min(1).max(32),
});
export const PresentationIntentSchema = PresentationIntentRequestSchema.extend({
  expiresAt: TimestampSchema,
  signature: proofToken,
});
export const PresentationRequestSchema = z.strictObject({
  intent: PresentationIntentSchema,
  evidence: z.strictObject({ kind: z.literal('sun'), tag: TagReadSchema }),
});
export const PresentationReceiptSchema = z.strictObject({
  state: z.enum(['reserved', 'cancelled', 'used', 'expired']),
  presentation: proofToken,
  expiresAt: TimestampSchema,
});
export const PresentationRedeemSchema = PresentationReferenceSchema.extend({
  continuation: IdSchema,
  idempotencyKey: UuidV7Schema,
});
export type PresentationIntent = z.infer<typeof PresentationIntentSchema>;
export type PresentationRequest = z.infer<typeof PresentationRequestSchema>;
export type PresentationReceipt = z.infer<typeof PresentationReceiptSchema>;
export type PresentationRedeem = z.infer<typeof PresentationRedeemSchema>;
