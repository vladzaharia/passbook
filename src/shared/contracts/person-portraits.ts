import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { ProfileETagSchema } from './person-profile.ts';

export const PORTRAIT_BYTES = 1_400_000;
export const PortraitLeaseSchema = z.strictObject({ id: IdSchema, expiresAt: TimestampSchema });
export const PortraitUploadSchema = z.strictObject({
  image: z
    .string()
    .min(4)
    .max(PORTRAIT_BYTES)
    .regex(/^[a-zA-Z0-9+/]+={0,2}$/)
    .refine((s) => s.length % 4 === 0),
});
export const PortraitVersionSchema = z.strictObject({
  id: IdSchema,
  changedAt: TimestampSchema,
  operation: z.enum(['set', 'remove']),
  assurance: z.literal('self'),
});
export const PortraitHistorySchema = z.strictObject({
  etag: ProfileETagSchema,
  items: z.array(PortraitVersionSchema).max(12),
});
export type PortraitHistory = z.infer<typeof PortraitHistorySchema>;
