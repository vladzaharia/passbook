import { z } from 'zod';
import { IdSchema } from './common.ts';

export const KioskProfileAttemptActionSchema = z.strictObject({ attemptId: IdSchema });
export const KioskProfileAttemptActionResultSchema = z.strictObject({
  actionId: z
    .string()
    .min(1)
    .max(32)
    .refine((value) => value !== 'auto'),
});
