import { z } from 'zod';
import { IdSchema } from './common.ts';
import { NfcReaderStatusSchema } from './nfc-reader.ts';
import { ScanRoleSchema } from './scan.ts';
import { ZoneIdsSchema } from './scan-access.ts';
import { MARQUEE_PRESETS } from './scan-customer-display.ts';
import { DeviceTypeSchema } from './scan-device-type.ts';
import { ReportedArrangementSchema, ReportedDisplaySchema } from './scan-displays.ts';
import { NativeHardwareEntrySchema, ReportedHardwareSchema } from './scan-hardware.ts';
import { ScreenWaySchema } from './scan-screen.ts';

/**
 * A Staff device's layout: Handheld (`phone`) or Console (`operator`). Only `deviceRole: 'scan'`
 * has one. Layout and sign-in method are independent: an admin is another device in the session.
 */
export const ScanSurfaceSchema = z.enum(['phone', 'operator']);
export type ScanSurface = z.infer<typeof ScanSurfaceSchema>;
/** `auto` picks among the layouts the plan allows (`surfaceFor`). */
export const ScanSurfaceChoiceSchema = z.enum(['auto', ...ScanSurfaceSchema.options]);
export type ScanSurfaceChoice = z.infer<typeof ScanSurfaceChoiceSchema>;
/**
 * How a Console's input mode is fixed: `touch` or `keys` pins it, `auto` follows the signals. Only
 * a Staff device has one.
 */
export const ScanInputPinSchema = z.enum(['auto', 'touch', 'keys']);
export type ScanInputPin = z.infer<typeof ScanInputPinSchema>;
/** The kinds a create takes. A kiosk is made by the kiosk wizard once its storage lands (K0). */
export const CreatableDeviceRoleSchema = z.enum(['scan', 'customer', 'monitor']);
/**
 * How the shell holds the screen now: `managed` is the silent MDM or device-owner lock, `pinned`
 * Android screen pinning, `manual` Guided Access started by hand, `none` unlocked.
 */
export const NativeLockSchema = z.enum(['none', 'manual', 'pinned', 'managed']);
export const NativeScannerCapabilitiesSchema = z.strictObject({
  platform: z.enum(['ios', 'android']),
  appVersion: z.string().max(32),
  camera: z.strictObject({
    available: z.boolean(),
    permission: z.enum(['unknown', 'prompt', 'granted', 'denied', 'restricted', 'unavailable']),
  }),
  keyboard: z.strictObject({
    supported: z.boolean(),
    connected: z.boolean().nullable(),
    connectionObservable: z.boolean(),
  }),
  nfc: z.strictObject({
    available: z.boolean(),
    reading: z.boolean(),
    /** The app reads tags without a `tagRead` request (wire v2). */
    continuous: z.boolean().optional(),
    /** `tag-write` is listed only when the page listed `tagWrite` and the shell can write Basic tags. */
    formats: z.array(z.enum(['ndef', 'wallet-vas', 'tag-uid', 'tag-sun', 'tag-write'])).max(5),
  }),
  /** The shell plays `{op:'haptic', pattern}` (wire v1). */
  haptics: z.boolean().optional(),
  /** Absent from an older shell: unknown, treated as `none`. */
  lock: NativeLockSchema.optional(),
  vas: z.strictObject({
    deviceSupported: z.boolean(),
    available: z.boolean(),
    reader: z.enum(['proximityReader', 'android-native', 'none']),
    reason: z.string().max(240),
  }),
  /** @deprecated Read while any supported app sends it; use `inputs`. Keyboard wedge presence; not NFC readers. */
  externalReader: z
    .strictObject({ mode: z.enum(['keyboard', 'unknown']), connected: z.boolean().nullable() })
    .optional(),
  /** Presence per scan input (I1). Absent from an older shell: read `camera`, `nfc` and `externalReader`. */
  inputs: z
    .strictObject({
      camera: z.boolean(),
      /** A native barcode engine, broadcast intents, or a HID scanner seen or connected. */
      barcode: z.boolean(),
      /** Built-in NFC the app can read with now (iPad: false). */
      nfc: z.boolean(),
      /** External NFC readers attached now, one entry each. */
      externalNfc: z
        .array(
          z.strictObject({
            transport: z.enum(['usb', 'bluetooth', 'keyboard']),
            connected: z.boolean(),
          }),
        )
        .max(4),
    })
    .optional(),
  customerDisplay: z.strictObject({
    supported: z.boolean(),
    available: z.boolean(),
    active: z.boolean(),
  }),
  /**
   * `division` is present only when the fold separates content (any dual-screen device, any half-opened
   * fold), with width or height 0 for a non-occluding fold; under the `auto` arrangement the web uses the
   * duo layout iff it is present, and every preset's resolver reads it as the hinge. The rect is in the same
   * viewport CSS px as the size of the `main` region in the `displays` event (`divisionFromLayout`).
   * `posture: 'folded'` also covers a foldable with only its cover display in use.
   */
  layout: z
    .strictObject({
      posture: z.enum(['unknown', 'folded', 'unfolded', 'half-folded']),
      division: z
        .strictObject({
          x: z.number().min(0).max(32768),
          y: z.number().min(0).max(32768),
          width: z.number().min(0).max(32768),
          height: z.number().min(0).max(32768),
        })
        .nullable(),
    })
    .optional(),
  /** Bridge v1, additive: one entry per unit. Reports carry the summary, not this list. */
  hardware: z.array(NativeHardwareEntrySchema).max(16).optional(),
});
export type NativeScannerCapabilities = z.infer<typeof NativeScannerCapabilitiesSchema>;
type ResolvedPreset = Exclude<(typeof MARQUEE_PRESETS)[number], 'auto'>;
/** The layout a Marquee screen drew, never `auto`: that is the choice, this is its result. */
export const MarqueeResolvedPresetSchema = z.enum(
  MARQUEE_PRESETS.filter((id): id is ResolvedPreset => id !== 'auto') as [
    ResolvedPreset,
    ...ResolvedPreset[],
  ],
);
export const ScanDeviceCapabilitiesSchema = z.strictObject({
  width: z.number().int().min(1).max(32768),
  height: z.number().int().min(1).max(32768),
  touch: z.boolean(),
  camera: z.enum(['unknown', 'available', 'unavailable']),
  keyboard: z.boolean(),
  nativeBarcode: z.boolean(),
  native: NativeScannerCapabilitiesSchema.omit({ hardware: true }).optional(),
  /** Found hardware by kind and state; failed customer-screen drafts (`scan.draft_failed`). Optional. */
  hardware: z.array(ReportedHardwareSchema).max(16).optional(),
  /** The external NFC reader's state; the server stamps `reportedAt`. No tag data, no serial beyond the label. */
  nfcReader: NfcReaderStatusSchema.omit({ reportedAt: true }).optional(),
  /** Regions the shell reports (kinds and sizes), and the arrangement in force and where it came from. Absent from an older client. */
  displays: z.array(ReportedDisplaySchema).max(3).optional(),
  arrangement: ReportedArrangementSchema.optional(),
  /** The preset a Marquee screen resolved to; the console shows it with the report's age. A stored row with an id this Worker does not know drops it on read. */
  marqueePreset: MarqueeResolvedPresetSchema.optional(),
  draftFailures: z.number().int().min(1).max(1_000_000).optional(),
  surfaces: z.array(ScanSurfaceSchema).min(1).max(2),
  preferred: ScanSurfaceSchema,
});
export type ScanDeviceCapabilities = z.infer<typeof ScanDeviceCapabilitiesSchema>;
/** Layouts an old cached client may still report; a report never sets the kind, so they are ignored. */
export const LEGACY_REPORTED_LAYOUTS = ['customer', 'desk'] as const;
const ReportedLayoutSchema = z.enum([...ScanSurfaceSchema.options, ...LEGACY_REPORTED_LAYOUTS]);
export const ReportedScanDeviceCapabilitiesSchema = ScanDeviceCapabilitiesSchema.extend({
  surfaces: z.array(ReportedLayoutSchema).min(1).max(2),
  preferred: ReportedLayoutSchema,
  /** The ways a guest can present a pass here, from the staff client's input selector. Report input only: never echoed, and the strict capabilities schema refuses it. */
  ways: z.array(ScreenWaySchema).max(4).optional(),
});
export type ReportedScanDeviceCapabilities = z.infer<typeof ReportedScanDeviceCapabilitiesSchema>;

/** Shared: anyone allowed signs in. Personal: only `personalStaffId`, PIN only (SDA §2). */
export const DeviceOwnershipSchema = z.enum(['shared', 'personal']);
/** Who hears a request: the chime or takeover, the badge only, or nothing. */
export const DeviceAlertsSchema = z.enum(['ring', 'badge', 'off']);
/**
 * A Staff device's own settings (SDA §2), admin only, never through reach. Absent on read: Shared,
 * a `manager` ceiling, the layout's alerts (`defaultAlerts`) and every zone in the session.
 */
export const StaffDeviceFieldsSchema = z.strictObject({
  ownership: DeviceOwnershipSchema.optional(),
  /** The one person who signs in on a Personal device. Null or absent on a Shared one. */
  personalStaffId: IdSchema.nullable().optional(),
  /** The highest role that may sign in here; above it, `SIGN_IN_ROLE_NOT_ALLOWED`. */
  signInCeiling: ScanRoleSchema.optional(),
  alerts: DeviceAlertsSchema.optional(),
  /** Zone ids in the session that ring here and fill the default view. Null or absent: all zones. */
  coverage: ZoneIdsSchema.nullable().optional(),
});
export type StaffDeviceFields = z.infer<typeof StaffDeviceFieldsSchema>;

/** Shared Handheld badges; a Console or a Personal device rings. */
export const defaultAlerts = (surface: ScanSurface, ownership: 'shared' | 'personal') =>
  surface === 'operator' || ownership === 'personal' ? ('ring' as const) : ('badge' as const);

/** A Personal device names its person; a Shared one names nobody. */
export function staffDeviceFieldsValid(f: StaffDeviceFields): boolean {
  if (f.ownership === 'personal') return typeof f.personalStaffId === 'string';
  return f.personalStaffId === undefined || f.personalStaffId === null;
}

/** A door's join code (DIRECTION §7, D2): short-lived, shown once, stored hashed. */
export const ScanJoinCodeValueSchema = z.string().min(8).max(32);
/**
 * `POST /scan/pair` and `/pair/preview` with a join code as well as today's pairing code: exactly
 * one of the two. `ScanPairRequestSchema` stays the shape the routes take until the join route lands.
 */
export const ScanPairJoinRequestSchema = z
  .object({
    code: z.string().min(10).max(16).optional(),
    joinCode: ScanJoinCodeValueSchema.optional(),
  })
  .refine((body) => (body.code === undefined) !== (body.joinCode === undefined), {
    message: 'Send a pairing code or a join code.',
  });
export type ScanPairJoinRequest = z.infer<typeof ScanPairJoinRequestSchema>;
/** The type a join proposes from the report and the code's family. Only the Console sets a type. */
export const ProposedDeviceTypeSchema = DeviceTypeSchema.exclude(['monitor']);
export type ProposedDeviceType = z.infer<typeof ProposedDeviceTypeSchema>;
