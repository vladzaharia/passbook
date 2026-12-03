import { z } from 'zod';
import { normaliseSetupCode } from '../print-code.ts';
import { IdSchema, TimestampSchema } from './common.ts';

/**
 * Badge onboarding (BO1). Split from `scan-badges.ts`, which re-exports it. The setup code is the
 * only first-set proof for the personal badge PIN and appears in exactly one response shape,
 * `SetupCodeIssueSchema`; no read schema carries a code, a PIN or a secret.
 */

/** Typed `XXXX-XXXX` or pasted; the server normalizes case, the dash and print-code aliases. */
export const SetupCodeInputSchema = z
  .string()
  .max(32)
  .refine((v) => normaliseSetupCode(v) !== null, 'Enter the 8-character setup code.');

/** Issued once at link, new code or reset. A replay answers `setupCode: null`. */
export const SetupCodeIssueSchema = z.strictObject({
  setupCode: z
    .string()
    .regex(/^[2-9CFHJKMPRTVWX]{4}-[2-9CFHJKMPRTVWX]{4}$/)
    .nullable(),
  /** Null when no code is stored: the person already has a badge PIN. */
  setupExpiresAt: TimestampSchema.nullable(),
});

/** `POST /scan-staff/{id}/badge-pin/reset`: `badgeId` asks for a fresh code for that link. */
export const ResetBadgePinRequestSchema = z.strictObject({ badgeId: IdSchema.optional() });

/** What the admin lists show per person and per badge. */
export const BADGE_STATES = [
  'none',
  'invited',
  'claimed',
  'pin_set',
  'ready',
  'code_expired',
  'review',
] as const;
export const BadgeStateSchema = z.enum(BADGE_STATES);

/** Admin read: derived on the server, never client-stated. Times are null until the step happens. */
export const BadgeOnboardingSchema = z.strictObject({
  state: BadgeStateSchema,
  invitedAt: TimestampSchema.nullable(),
  inviteCount: z.number().int().nonnegative(),
  claimedAt: TimestampSchema.nullable(),
  pinSetAt: TimestampSchema.nullable(),
  wallet: z.strictObject({
    devices: z.number().int().nonnegative(),
    takeovers: z.number().int().nonnegative(),
    google: z.boolean(),
  }),
  firstSignInAt: TimestampSchema.nullable(),
  setupExpiresAt: TimestampSchema.nullable(),
  review: z.boolean(),
});

/** Holder read, on `GET /me/badges`: the first unmet step, worked out on the server. */
export const MY_BADGE_NEXT = ['claim', 'pin', 'wallet', 'done'] as const;
export const MyBadgeOnboardingSchema = z.strictObject({
  next: z.enum(MY_BADGE_NEXT),
  setupCodeExpiresAt: TimestampSchema.nullable(),
  hasTag: z.boolean(),
});

/** `POST /scan-staff/{id}/badges/{badgeId}/invite` (API keys allowed; capped 3 a day). */
export const BadgeInviteResponseSchema = z.strictObject({ invitedAt: TimestampSchema });

/** `POST /me/badges/{staffId}/not-me`: opens a review and mails admins; the PIN is unchanged. */
export const BadgeNotMeRequestSchema = z.strictObject({ badgeId: IdSchema });
export const BadgeNotMeResponseSchema = z.strictObject({ ok: z.literal(true) });

/** `PUT /me/badges/{staffId}/pin` answers `{ok:true}`; a Test badge adds `dryRun` and saves nothing. */
export const SetBadgePinResponseSchema = z.strictObject({
  ok: z.literal(true),
  dryRun: z.literal(true).optional(),
});

/** Setup-card and wizard errors beyond `scan-badges.ts`'s list. */
export const BADGE_ONBOARDING_ERROR_CODES = [
  'SETUP_CODE_EXPIRED',
  'SETUP_CODE_INVALID',
  'BADGE_PASS_NO_HOLDER',
  'BADGE_HOLDER_MISMATCH',
  'BADGE_PIN_ALREADY_SET',
  'BADGE_READY',
] as const;
