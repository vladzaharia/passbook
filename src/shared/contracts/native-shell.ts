import { z } from 'zod';
import { safeNextPath } from '../next.ts';
import { TimestampSchema } from './common.ts';
import {
  NativeDeviceModeEventSchema,
  NativeDeviceModeOpSchema,
  NativeLockChangedEventSchema,
  NativePowerEventSchema,
} from './native-device-mode.ts';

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
] as const;
export const NativeShellFeatureSchema = z.enum(NATIVE_SHELL_FEATURES);
export type NativeShellFeature = z.infer<typeof NativeShellFeatureSchema>;

/** `features` holds at most this many names, each at most `MAX_FEATURE_NAME_LENGTH` characters. */
export const MAX_BRIDGE_FEATURES = 16;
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
