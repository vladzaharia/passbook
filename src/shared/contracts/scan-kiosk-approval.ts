import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { ScanPinSchema } from './scan.ts';

/** The fixed staff-copy lines a soft refusal can show on the approval sheet; never a raw reason code. */
export const KioskApprovalReasonSchema = z.enum([
  'already_done',
  'still_inside',
  'full',
  'outside_hours',
]);
/**
 * The review sheet for one refused read, sent only in answer to a verified staff badge read.
 * `grant` is single use and bound to that read. With `needsPin` nothing else is sent until the
 * personal PIN verifies. `at` is the earlier check-in time and only for `already_done` and `still_inside`.
 */
export const KioskApprovalSchema = z.strictObject({
  grant: IdSchema,
  expiresAt: TimestampSchema,
  needsPin: z.literal(true).optional(),
  /** First name and last initial. */
  staff: z.strictObject({ name: PlainLineSchema(32) }).optional(),
  guest: z
    .strictObject({
      /** First name and last initial. */
      name: PlainLineSchema(32),
      passType: PlainLineSchema(40),
      reason: KioskApprovalReasonSchema,
      at: TimestampSchema.optional(),
    })
    .optional(),
});
export type KioskApproval = z.infer<typeof KioskApprovalSchema>;
/** `POST /scan/kiosk/approve/pin`: the personal PIN for a read that asked for it; answers with a new grant. */
export const KioskApprovePinSchema = z.strictObject({ grant: IdSchema, pin: ScanPinSchema });
/** `POST /scan/kiosk/approve`: redeems the grant for the one admit. */
export const KioskApproveSchema = z.strictObject({ grant: IdSchema });
