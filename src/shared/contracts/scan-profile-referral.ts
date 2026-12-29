import { z } from 'zod';
import { TimestampSchema } from './common.ts';
import { UuidV7Schema } from './scan-base.ts';

const locator = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const ProfileReferralMintSchema = z.strictObject({ idempotencyKey: UuidV7Schema });
export const ProfileReferralMintResultSchema = z.strictObject({
  dispatchRef: locator,
  expiresAt: TimestampSchema,
});
export const ProfileReferralExchangeSchema = z.strictObject({
  dispatchRef: locator,
  idempotencyKey: UuidV7Schema,
});
export const ProfileReferralCancelSchema = z.strictObject({ dispatchRef: locator });
export const ProfileReferralCancelledSchema = z.strictObject({ cancelled: z.literal(true) });
