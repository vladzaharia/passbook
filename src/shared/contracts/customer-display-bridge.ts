import { z } from 'zod';
import { ScanCustomerViewReadSchema } from './scan-customer.ts';
import { CustomerDisplaySettingsReadSchema } from './scan-customer-display.ts';
import { ScreenInfoSchema } from './scan-screen.ts';

/**
 * The message the native shell passes to the customer-display page (`window.PassBookCustomerDisplay`).
 * Native passes the JSON through (CustomerDisplay.swift, DisplayModel.java). It sends `view`,
 * `screenInfo` and `display` only when the accessory page lists the `customerView` feature in its
 * hello; otherwise the message is the status record alone, as before.
 */
export const DISPLAY_MESSAGE_MAX_BYTES = 16 * 1024;

export const DisplayStatusSchema = z.enum([
  'ready',
  'checking',
  'accepted',
  'checkedOut',
  'rejected',
  'failed',
]);
export const DisplayBrandingSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  logoSha: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});

export const DisplayMessageSchema = z.strictObject({
  status: DisplayStatusSchema,
  revision: z.number().int().nonnegative(),
  branding: DisplayBrandingSchema.nullable().optional(),
  /** The station's Sound setting (`ScannerSettings.sound`); absent keeps the last value, off at first. */
  sound: z.boolean().optional(),
  /** The body to draw; `null` is idle. Read tolerantly: a newer server's keys are dropped, not refused. */
  view: ScanCustomerViewReadSchema.nullable().optional(),
  screenInfo: ScreenInfoSchema.optional(),
  display: CustomerDisplaySettingsReadSchema.optional(),
  /** The customer view level the page speaks (`CUSTOMER_VIEW_LEVEL`). Absent: 1. */
  level: z.number().int().min(1).max(9).optional(),
});
export type DisplayMessage = z.infer<typeof DisplayMessageSchema>;

/** Parse one raw message from the shell: over 16 KB or not JSON is a failure, never a throw. */
export function parseDisplayMessage(raw: string) {
  if (new TextEncoder().encode(raw).length > DISPLAY_MESSAGE_MAX_BYTES) {
    return DisplayMessageSchema.safeParse(null);
  }
  try {
    return DisplayMessageSchema.safeParse(JSON.parse(raw));
  } catch {
    return DisplayMessageSchema.safeParse(null);
  }
}
