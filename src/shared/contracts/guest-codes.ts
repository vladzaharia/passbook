import { z } from 'zod';
import { TimestampSchema } from './common.ts';
import { QuadCodeInputSchema, QuadCodeSchema } from './quad-code.ts';

/** Guest codes are QuadCodes: 8 characters, shown as two groups of four. */
export { QUAD_LENGTH as GUEST_CODE_LENGTH } from '../quad-code.ts';
export const GuestCodeSchema = QuadCodeSchema;
export const GuestCodeInputSchema = QuadCodeInputSchema;
/** `POST /passes/{id}/guest-code`: a new code replaces the old one. Shown once, never stored in clear. */
export const GuestCodeRotatedSchema = z.strictObject({
  code: GuestCodeSchema,
  expiresAt: TimestampSchema,
});
export type GuestCodeRotated = z.infer<typeof GuestCodeRotatedSchema>;
