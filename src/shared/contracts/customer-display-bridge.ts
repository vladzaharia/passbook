import { z } from 'zod';
import {
  CUSTOMER_VIEW_LEVEL,
  downgradeCustomerView,
  ScanCustomerViewReadSchema,
  ScanCustomerViewSchema,
} from './scan-customer.ts';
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

/** An IANA zone name as `ScanSession.timeZone` carries it (`z.string()`), and one `Intl` can resolve. */
const isZone = (value: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** Read tolerantly: a newer native shell's keys are dropped, not refused. */
export const DisplayMessageSchema = z.object({
  status: DisplayStatusSchema,
  revision: z.number().int().nonnegative(),
  branding: DisplayBrandingSchema.nullable().optional(),
  /** The station's Sound setting (`ScannerSettings.sound`); absent keeps the last value, off at first. */
  sound: z.boolean().optional(),
  /**
   * The org's time zone (`ScanSession.timeZone`), for sleep hours and the clock. Sent for native decoders:
   * the shell fills it with the org zone, else `DEFAULT_TIME_ZONE`, never UTC. An unreadable zone reads as
   * absent, and the page falls back to `DEFAULT_TIME_ZONE`. `downgradeDisplayMessage` leaves it in at every level.
   */
  timeZone: z.string().max(64).refine(isZone).optional().catch(undefined),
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

/**
 * What a page that said `level` in its hello (absent: 1) is sent for one raw message, or `null` when
 * the message is dropped (`parseDisplayMessage` fails). From level 2 the message is unchanged. Below,
 * `level` goes and `view` is downgraded (`downgradeCustomerView`); a `view` that fails the strict
 * `ScanCustomerViewSchema` is removed, never passed on. Other keys, known or not, stay.
 */
export function downgradeDisplayMessage(
  raw: string,
  level?: number,
): Record<string, unknown> | null {
  if (!parseDisplayMessage(raw).success) return null;
  const message = JSON.parse(raw) as Record<string, unknown>;
  if ((level ?? 1) >= CUSTOMER_VIEW_LEVEL) return message;
  const { level: _level, view, ...rest } = message;
  if (view === undefined || view === null) return view === null ? { ...rest, view: null } : rest;
  const parsed = ScanCustomerViewSchema.safeParse(view);
  if (!parsed.success) return rest;
  // The raw view, not the parse output: the schema trims and normalizes text, the shell must not.
  return { ...rest, view: downgradeCustomerView(view as typeof parsed.data, level) };
}
