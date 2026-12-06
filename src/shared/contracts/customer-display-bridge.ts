import { z } from 'zod';
import { ScanCustomerViewReadSchema } from './scan-customer.ts';
import { CustomerDisplaySettingsReadSchema } from './scan-customer-display.ts';
import { ScreenInfoReadSchema } from './scan-screen.ts';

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

/** Read tolerantly: a newer native shell's keys are dropped, not refused. */
export const DisplayMessageSchema = z.object({
  status: DisplayStatusSchema,
  revision: z.number().int().nonnegative(),
  branding: DisplayBrandingSchema.nullable().optional(),
  /** The station's Sound setting (`ScannerSettings.sound`); absent keeps the last value, off at first. */
  sound: z.boolean().optional(),
  /** The body to draw; `null` is idle. Read tolerantly: a newer server's keys are dropped, not refused. */
  view: ScanCustomerViewReadSchema.nullable().optional().catch(undefined),
  screenInfo: ScreenInfoReadSchema,
  display: CustomerDisplaySettingsReadSchema.optional(),
  /** The customer view level of `view`, echoing the page's hello (`DisplayPageHelloSchema`). Absent: 1. */
  level: z.number().int().min(1).max(9).optional().catch(undefined),
});
/**
 * The page's hello to the shell. `features` lists what the page can draw (`customerView` asks for
 * `view`, `screenInfo` and `display`); `level` is the customer view level it speaks
 * (`CUSTOMER_VIEW_LEVEL`), absent for 1. Unknown keys are dropped.
 */
export const DisplayPageHelloSchema = z.object({
  features: z.array(z.string().max(32)).max(16).optional().catch(undefined),
  level: z.number().int().min(1).max(9).optional().catch(undefined),
});
export type DisplayPageHello = z.infer<typeof DisplayPageHelloSchema>;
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
