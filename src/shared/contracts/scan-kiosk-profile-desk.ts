import { z } from 'zod';
import { IdSchema } from './common.ts';
import { TagUidSchema } from './nfc-tag-read.ts';
import { UuidV7Schema } from './scan-base.ts';
export const KioskDeskChallengeSchema = z.strictObject({
  attemptId: IdSchema,
  idempotencyKey: UuidV7Schema,
});

const open = z.strictObject({
  challengeId: IdSchema,
  idempotencyKey: UuidV7Schema,
});
export const KioskDeskOpenSchema = z.union([
  open.extend({ presentation: z.string().min(1).max(256) }),
  open.extend({ basic: z.strictObject({ uid: TagUidSchema }) }),
]);
export type KioskDeskOpenInput = z.infer<typeof KioskDeskOpenSchema>;
