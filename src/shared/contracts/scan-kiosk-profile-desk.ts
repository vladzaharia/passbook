import { z } from 'zod';
import { IdSchema } from './common.ts';
import { UuidV7Schema } from './scan-base.ts';
export const KioskDeskChallengeSchema = z.strictObject({
  attemptId: IdSchema,
  idempotencyKey: UuidV7Schema,
});

export const KioskDeskOpenSchema = z.strictObject({
  challengeId: IdSchema,
  idempotencyKey: UuidV7Schema,
  presentation: z.string().min(1).max(256),
});
