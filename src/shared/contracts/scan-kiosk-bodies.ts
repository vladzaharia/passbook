import { z } from 'zod';
import { EmailSchema, IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { GuestCodeInputSchema } from './guest-codes.ts';
import { ScanPinSchema, ScanRoleSchema } from './scan.ts';
import { AgreementAcceptanceInputSchema } from './scan-agreements.ts';
import { KioskHostSchema } from './scan-hosts.ts';

/** Kiosk request bodies and the staff-session answers, split out of `scan-kiosk.ts` (re-exported there). */
export const KioskCodeSchema = z.strictObject({ code: GuestCodeInputSchema });
export const KioskConfirmSchema = z.strictObject({
  handles: z.array(z.string().min(1).max(128)).min(1).max(8),
  /** Redeems a `kiosk_admit` grant (K-D18). */
  approval: z.strictObject({ requestId: IdSchema }).optional(),
});
const DetailSchema = z.strictObject({
  firstName: PlainLineSchema(24),
  lastName: PlainLineSchema(40),
  email: EmailSchema,
  phone: PlainLineSchema(24).optional(),
  company: PlainLineSchema(60).optional(),
  news: z.boolean().optional(),
});
export const KioskWalkInSchema = z.strictObject({
  details: DetailSchema,
  acceptances: z.array(AgreementAcceptanceInputSchema).max(5),
  hostId: KioskHostSchema.shape.id.optional(),
  /** Dedupes retries only; a repeat email still gets a new pass (K-D9). */
  idempotencyKey: z.string().min(8).max(64),
});
export const KioskHandoffRevokeParamsSchema = z.strictObject({ id: IdSchema });
export const KioskStaffAdmitSchema = z.union([
  z.strictObject({ lastRefusal: z.literal(true) }),
  z.strictObject({ handles: z.array(z.string().min(1).max(128)).min(1).max(8) }),
]);
/** Exit needs a fresh PIN with the binding. */
export const KioskStaffExitSchema = z.strictObject({ pin: ScanPinSchema });
/** `POST|DELETE /scan/staff` and `POST /scan/device` to a kiosk: who is in and until when (`expiresAt`, null when nobody), never the staff list, workspace or session. */
export const KioskStaffSessionSchema = z.strictObject({
  staff: z.strictObject({ name: z.string().max(80), role: ScanRoleSchema }).nullable(),
  expiresAt: TimestampSchema.nullable(),
});
export type KioskStaffSession = z.infer<typeof KioskStaffSessionSchema>;
/** `POST …/staff/pause` and `/resume`: the state after the call. */
export const KioskPausedSchema = z.strictObject({ paused: z.boolean() });
/** `POST …/staff/exit`: the device token is revoked; the next call is a 401 with reason `unpaired`. */
export const KioskUnpairedSchema = z.strictObject({ unpaired: z.literal(true) });
