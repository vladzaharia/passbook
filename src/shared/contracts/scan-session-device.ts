import { z } from 'zod';
import { IdSchema, ModeSchema, TimestampSchema } from './common.ts';

/** `POST /scan/devices/{id}/sign-out` and `POST /scanners/{id}/sign-out`: the binding ended, and the help claims it held reopened. */
export const ScanDeviceSignOutSchema = z.object({
  scannerId: IdSchema,
  endedAt: TimestampSchema,
  claimsReopened: z.number().int().nonnegative(),
});
/** `POST /scan/devices/{id}/pause` and `/resume`: the kiosk's state after the call, and when it changed. */
export const ScanDevicePauseSchema = z.object({
  scannerId: IdSchema,
  paused: z.boolean(),
  at: TimestampSchema,
});
export const ScanPairRequestSchema = z.object({ code: z.string().min(10).max(16) });
export const ScanPairPreviewSchema = z.object({
  scannerName: z.string(),
  /** The session the device would join; absent for a legacy scanner. */
  sessionName: z.string().nullable().default(null),
  orgName: z.string(),
  mode: ModeSchema,
});
export const ScanStaffSignInSchema = z.object({
  /** Omitted: the PIN is matched among the org's active Door and Desk staff. `STAFF_NAME_REQUIRED` says to send the name. */
  staffId: IdSchema.optional(),
  pin: z.string().regex(/^\d{6}$/),
});
