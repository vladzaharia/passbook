import { z } from 'zod';
import { safeNextPath } from '../next.ts';
import { TimestampSchema } from './common.ts';
import {
  NativeDeviceModeEventSchema,
  NativeDeviceModeOpSchema,
  NativeLockChangedEventSchema,
  NativePowerEventSchema,
} from './native-device-mode.ts';
import { ScanInputSwitchSchema } from './scan-inputs.ts';

/**
 * Native staff app shell features (wire v2, additive like `scanAck`). Both sides list a feature in
 * `features`; neither sends its messages otherwise. Tag and reader messages live in their own files.
 */
export const NATIVE_SHELL_FEATURES = [
  'nativeSignIn',
  'shell',
  'insets',
  'crashReports',
  'lockTask',
  'deviceMode',
  'power',
  'brightness',
  'inputs',
] as const;
export const NativeShellFeatureSchema = z.enum(NATIVE_SHELL_FEATURES);
export type NativeShellFeature = z.infer<typeof NativeShellFeatureSchema>;

/**
 * `features` holds at most this many names, each at most `MAX_FEATURE_NAME_LENGTH` characters. Both
 * sides list well over 16 already (Android alone about 17), and a name past the cap is dropped
 * without an error, so the shells mirror this one constant.
 */
export const MAX_BRIDGE_FEATURES = 32;
export const MAX_FEATURE_NAME_LENGTH = 32;
export const BridgeFeaturesSchema = z
  .array(z.string().min(1).max(MAX_FEATURE_NAME_LENGTH))
  .max(MAX_BRIDGE_FEATURES);

/** The shells append `PassBookStaff/<version> (<ios|android>)` to the user agent. */
export const NATIVE_UA_MARKER = 'PassBookStaff';
const UA_RE = /\bPassBookStaff\/([0-9A-Za-z][0-9A-Za-z.+-]{0,31}) \((ios|android)\)/;
export type NativeUserAgent = { version: string; platform: 'ios' | 'android' };
export function parseNativeUserAgent(ua: string | null | undefined): NativeUserAgent | null {
  const m = ua ? UA_RE.exec(ua) : null;
  return m ? { version: m[1] as string, platform: m[2] as 'ios' | 'android' } : null;
}

/** The lowest level the shell sets: 0 turns the backlight off on some Android panels. */
export const BRIGHTNESS_MIN = 0.05;
export const BRIGHTNESS_MAX_RAMP_MS = 5000;

const Id = z.string().min(1).max(100);
const Version = z.literal(2).optional();
/** An in-app path the server's `safeNextPath` accepts, never under `/auth`. */
const AppPath = z
  .string()
  .max(512)
  .refine((p) => safeNextPath(p) !== null && !/^\/auth(\/|$|\?)/.test(p));

/** Web to app. */
export const NativeShellOpSchema = z.discriminatedUnion('op', [
  z.strictObject({
    version: Version,
    op: z.literal('signIn'),
    id: Id,
    next: AppPath,
    stepUp: z.literal(true).optional(),
    prompt: z.literal('login').optional(),
  }),
  z.strictObject({
    version: Version,
    op: z.literal('openSettings'),
    id: Id,
    target: z.enum(['app', 'shell', 'camera', 'bluetooth', 'nfc']),
  }),
  z.strictObject({
    version: Version,
    op: z.literal('openWindow'),
    id: Id,
    kind: z.enum(['admin', 'customer']),
    path: AppPath,
  }),
  z.strictObject({
    version: Version,
    op: z.literal('crashReportsAck'),
    ids: z.array(Id).min(1).max(20),
  }),
  /**
   * Deprecated for Kiosk, Customer screen and Monitor: their lock follows the stored type
   * (`native-device-mode.ts`) and a locking profile refuses this op. Kept for A7's Staff device.
   */
  z.strictObject({ version: Version, op: z.literal('lockTask'), id: Id, on: z.boolean() }),
  /**
   * Customer-screen backlight (G15). `null` hands the backlight back to the system. Absent `rampMs`
   * means 0. The reply is the generic `shellResult`; only `UNSUPPORTED` and a profile's
   * `NOT_PERMITTED` mean the page falls back to its overlay (`latchesOverlay`), after sending
   * `level: null`. The shell's rules are in `native-device-policy.ts`. A shell that lists no
   * `brightness` feature never receives this op. A stray op reaches a locked old shell, which answers
   * `NOT_PERMITTED`, or an unlocked one, which drops it (the page then times out). B1 gates the page
   * overlay by device type and wires `acceptsShellResult` in the same change that advertises `brightness`.
   */
  z.strictObject({
    version: Version,
    op: z.literal('brightness'),
    id: Id,
    level: z.number().min(BRIGHTNESS_MIN).max(1).nullable(),
    rampMs: z.number().int().min(0).max(BRIGHTNESS_MAX_RAMP_MS).optional(),
  }),
  /**
   * The session's resolved input switches (I1), sent on load and on every settings change. Sent only
   * when the shell lists `inputs`. It masks the shell's own policy: `off` stops that input's readers
   * (Android reader mode for `nfc`); `auto` lets the shell arm it, but never what the profile, a
   * kiosk's reader pin or reader ownership forbids. No reply.
   */
  z.strictObject({
    version: Version,
    op: z.literal('inputs'),
    barcode: ScanInputSwitchSchema,
    nfc: ScanInputSwitchSchema,
    nfcExternal: ScanInputSwitchSchema,
  }),
  NativeDeviceModeOpSchema,
]);
export type NativeShellOp = z.infer<typeof NativeShellOpSchema>;

export const CRASH_KINDS = ['crash', 'hang', 'webContent', 'anr', 'oom', 'native'] as const;
/** Codes only: no URL, path or address can fit the free-text fields. */
const Code = /^[A-Za-z0-9_.:,#+\- ]*$/;
/** Lenient like every app-to-web message: a newer shell may add a field. */
export const CrashReportSchema = z.object({
  id: Id,
  kind: z.enum(CRASH_KINDS),
  at: TimestampSchema,
  appVersion: z.string().min(1).max(32).regex(Code),
  os: z.string().min(1).max(32).regex(Code),
  detail: z.string().max(200).regex(Code),
});
export type CrashReport = z.infer<typeof CrashReportSchema>;
export const MAX_CRASH_REPORTS = 20;
export const CrashReportsSchema = z.array(CrashReportSchema).max(MAX_CRASH_REPORTS);

const Inset = z.number().min(0).max(2000);

/** App to web. Success of `signIn` navigates instead of sending an event. */
export const NativeShellEventSchema = z.discriminatedUnion('event', [
  z.object({
    version: Version,
    event: z.literal('signInEnded'),
    id: Id,
    outcome: z.enum(['cancelled', 'failed', 'unavailable']),
    code: z.enum(['NO_BROWSER', 'STATE_MISMATCH', 'LINK_UNVERIFIED']).optional(),
  }),
  z.object({
    version: Version,
    event: z.literal('shellResult'),
    id: Id,
    ok: z.boolean(),
    code: z
      .enum(['UNSUPPORTED', 'NO_TARGET', 'PATH_REFUSED', 'NO_WINDOW', 'NOT_PERMITTED'])
      .optional(),
  }),
  z.object({
    version: Version,
    event: z.literal('insets'),
    top: Inset,
    right: Inset,
    bottom: Inset,
    left: Inset,
    ime: Inset,
  }),
  z.object({
    version: Version,
    event: z.literal('crashReports'),
    reports: CrashReportsSchema,
  }),
  z.object({
    version: Version,
    event: z.literal('lockTask'),
    id: Id,
    on: z.boolean(),
    ok: z.boolean(),
    code: z.enum(['NOT_PERMITTED', 'UNSUPPORTED']).optional(),
  }),
  NativeDeviceModeEventSchema,
  NativeLockChangedEventSchema,
  NativePowerEventSchema,
]);
export type NativeShellEvent = z.infer<typeof NativeShellEventSchema>;
