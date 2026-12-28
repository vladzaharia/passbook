import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { TagReadSchema } from './nfc-tags.ts';
import { ScanPinSchema } from './scan.ts';

/** Rolling codes are `PBR1` + channel + handle + value; channel `W` is the portal's live code. */
export const ROLLING_CODE_PREFIX = 'PBR1';
export const PORTAL_CHANNEL = 'W';
/**
 * The portal code lives on the same phone as the mailbox: never a badge factor (review H5). The
 * refusal is the server's rule: `rolling-code.ts` refuses `W` after normalising case, whitespace
 * and AIM prefixes, on a code and on NDEF text or URI records. This check is only a UI hint.
 */
export const isPortalCode = (code: string): boolean =>
  code.startsWith(ROLLING_CODE_PREFIX + PORTAL_CHANNEL);

/** What a device presents at a sign-in, step-up or override sheet. The server classifies it. */
export const BadgeReadSchema = z.union([
  z.strictObject({
    code: z
      .string()
      .min(1)
      .max(1024)
      .refine((c) => !isPortalCode(c), 'A live portal code is not a badge.'),
    method: z.enum(['camera', 'wedge', 'nfc']),
  }),
  z.strictObject({ tag: TagReadSchema, method: z.literal('nfc') }),
]);
export type BadgeRead = z.infer<typeof BadgeReadSchema>;

/** A read that never says what it is: no `kind`, `factor`, `level` or "PIN ok". */
export const BadgeSignInSchema = z.strictObject({
  read: BadgeReadSchema,
  requirePersonalPin: z.boolean().optional(),
});
export const BadgePinSchema = z.strictObject({ challenge: IdSchema, pin: ScanPinSchema });
/** 401 `BADGE_PIN_REQUIRED`. No name: the pad says only "Enter your PIN" (review L4). */
export const BadgePinRequiredSchema = z.strictObject({
  code: z.literal('BADGE_PIN_REQUIRED'),
  challenge: IdSchema,
  expiresAt: TimestampSchema,
});

/**
 * `POST /scan/staff/step-up`: the personal PIN alone, a badge read, or the `BADGE_PIN_REQUIRED`
 * challenge with the PIN. The read is sent once; the PIN step never resends it.
 */
export const StaffStepUpSchema = z.union([
  z.strictObject({ pin: ScanPinSchema }),
  z.strictObject({ read: BadgeReadSchema, pin: ScanPinSchema.optional() }),
  BadgePinSchema,
]);
