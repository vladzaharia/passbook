import { z } from 'zod';
import { IdSchema, ModeSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import {
  defaultNfcReaderSettings,
  NfcReaderSettingsSchema,
  NfcReaderStatusSchema,
} from './nfc-reader.ts';
import { matchesReceiptOffer, ReceiptLocatorSchema } from './profile-receipt.ts';
import { ScanRoleSchema } from './scan.ts';
import { KioskAgreementTextSchema } from './scan-agreements.ts';
import { AppliedTypeSchema, DeviceTypeStateSchema } from './scan-device-type.ts';
import { KioskApprovalSchema } from './scan-kiosk-approval.ts';
import { KioskScreenReadSchema } from './scan-screen.ts';
import { SessionHoursSchema } from './scanning-sessions.ts';
import { BrightnessSettingsReadSchema, BrightnessSettingsSchema } from './screen-brightness.ts';

export type { KioskApproval } from './scan-kiosk-approval.ts';
export {
  KioskApprovalReasonSchema,
  KioskApprovalSchema,
  KioskApprovePinSchema,
  KioskApproveSchema,
} from './scan-kiosk-approval.ts';
export type { KioskStaffSession } from './scan-kiosk-bodies.ts';
export {
  KioskCodeSchema,
  KioskConfirmSchema,
  KioskHandoffRevokeParamsSchema,
  KioskPausedSchema,
  KioskStaffAdmitSchema,
  KioskStaffExitSchema,
  KioskStaffSessionSchema,
  KioskUnpairedSchema,
  KioskWalkInSchema,
} from './scan-kiosk-bodies.ts';

// Entitlement gates (added by billing package E15, not here): `scanning.selfCheckIn` for a kiosk,
// `scanning.kioskWalkIn` for `walkIn` and agreements. The server enforces them with `requireEntitled`.

export const KioskFindMeKindSchema = z.enum(['name_phone', 'email', 'member']);
export const KioskDirectionSchema = z.enum(['in', 'out', 'both']);
export const KioskPresetIdSchema = z.enum([
  'gym_front_door',
  'office_lobby',
  'event_entry',
  'museum',
  'coworking',
  'clinic',
  'club',
  'campus',
  'box_office',
]);
export const KioskWalkInFieldSchema = z.enum([
  'firstName',
  'lastName',
  'email',
  'phone',
  'company',
  'visiting',
  'news',
]);
export const KioskCameraSchema = z.enum(['unknown', 'available', 'unavailable']);
/** Default idle times: warn, then reset. */
const IdleSchema = z
  .strictObject({
    warnS: z.number().int().min(5).max(120),
    resetS: z.number().int().min(15).max(300),
  })
  .refine((i) => i.warnS < i.resetS, 'Warn before the reset.');
const WalkInSettingsSchema = z.strictObject({
  /** One of the session's accepted templates (K-D17). */
  templateId: IdSchema,
  fields: z
    .array(z.strictObject({ key: KioskWalkInFieldSchema, required: z.boolean() }))
    .min(2)
    .max(7),
  agreementIds: z.array(IdSchema).max(5),
  /** Email the picked host (`scan_hosts`) when the guest arrives. */
  emailHost: z.boolean(),
  handoff: z.enum(['qr', 'email', 'both']),
});
const CidrSchema = z
  .string()
  .max(50)
  .regex(/^[0-9a-fA-F:.]+\/\d{1,3}$/, 'Use a range like 203.0.113.0/24.');

/** `scanners.settings.kiosk` (K-D3): only on a kiosk device. */
export const KioskDeviceSettingsSchema = z.strictObject({
  entries: z.strictObject({
    pass: z.boolean(),
    findMe: z.boolean(),
    code: z.boolean(),
    walkIn: z.boolean(),
    leaving: z.boolean(),
  }),
  findMeKinds: z.array(KioskFindMeKindSchema).max(3),
  direction: KioskDirectionSchema,
  /** The session's hours when null, else the kiosk's own. */
  hours: SessionHoursSchema.nullable(),
  /** When help rings staff. Null: the same as `hours`. */
  staffedHours: SessionHoursSchema.nullable(),
  idle: IdleSchema,
  help: z.strictObject({ unstaffedText: PlainLineSchema(80) }),
  walkIn: WalkInSettingsSchema.nullable(),
  /** Lowest role that may exit or pause from the kiosk (default desk). */
  kioskExitRole: ScanRoleSchema,
  /** Lowest role that may admit anyway from the kiosk (default door). */
  kioskOverrideRole: ScanRoleSchema,
  network: z.strictObject({ cidrs: z.array(CidrSchema).max(20) }),
  /** Never longer than the pass retention; null: equal to it. */
  signatureRetentionDays: z.number().int().min(1).max(3650).nullable(),
  presetId: KioskPresetIdSchema.nullable(),
  /** The external NFC reader (NR0): off for a kiosk unless the admin turns it on. */
  nfcReader: NfcReaderSettingsSchema.default(defaultNfcReaderSettings('kiosk')),
  /** The verdict cue plays on the Lobby; off unless the admin turns it on. */
  sound: z.boolean().default(false),
  /** The backlight (G15). Absent: the defaults, with sleep after the staffed hours. */
  brightness: BrightnessSettingsSchema.optional(),
});
export type KioskDeviceSettings = z.infer<typeof KioskDeviceSettingsSchema>;
export const KioskCreateSchema = z.strictObject({
  deviceRole: z.literal('kiosk'),
  name: PlainLineSchema(80).optional(),
  kiosk: KioskDeviceSettingsSchema,
});
/** `.partial()` would apply the `nfcReader` and `sound` defaults and reset them on every PATCH. */
export const KioskPatchSchema = z.strictObject({
  kiosk: KioskDeviceSettingsSchema.omit({ nfcReader: true, sound: true }).partial().extend({
    nfcReader: NfcReaderSettingsSchema.optional(),
    sound: z.boolean().optional(),
    brightness: BrightnessSettingsSchema.optional(),
  }),
});

export const KioskScreenSchema = z.enum([
  'welcome',
  'goodbye',
  'choose',
  'partial',
  'see_desk',
  'staff_approve',
  'locked',
  'paused',
  'closed',
]);
/** First character, then masked: the only email form a kiosk is sent (`maskEmail`). */
const MaskedEmailSchema = z
  .string()
  .max(80)
  .regex(
    /^[^\s@\u2022]\u2022{3}@[^\s@\u2022]\u2022{3}(?:\.[A-Za-z0-9.-]{1,40})?$/,
    'Send the masked form.',
  );
/** What a kiosk is ever sent: no reason, sub, id (but the kiosk's own handoff), count (but `room`), full email or last name. `approval` is the one exception and holds the minimum above. */
export const KioskViewSchema = z
  .strictObject({
    /** The anonymous receipt link grants no access to the visit or the account. */
    receiptOffer: z.literal(true).optional(),
    receiptLocator: ReceiptLocatorSchema.optional(),
    screen: KioskScreenSchema,
    /** First name only. */
    greet: PlainLineSchema(24).optional(),
    /** Fills `{host}`: the host's display first name. */
    hostName: PlainLineSchema(24).optional(),
    /** Fills `{maskedEmail}`. */
    maskedEmail: MaskedEmailSchema.optional(),
    /** The words come from `KIOSK_COPY.pass.in` or `out`. */
    card: z.strictObject({ band: z.enum(['in', 'out']) }).optional(),
    /** The words come from `CUSTOMER_COPY.rewardReady`. */
    reward: z.strictObject({ ready: z.literal(true) }).optional(),
    rows: z
      .array(
        z.strictObject({
          handle: z.string().min(1).max(128),
          firstName: PlainLineSchema(24),
          /** Fills `{last2}`. */
          serialTail: z.string().regex(/^[0-9]{2}$/),
        }),
      )
      .max(4)
      .optional(),
    /** Partial groups only. */
    room: z.number().int().min(1).max(999).optional(),
    hostNotified: z.boolean().optional(),
    approval: KioskApprovalSchema.optional(),
    /** On `see_desk` after a scan: an override can lift this refusal. Absent means no. */
    overridable: z.boolean().optional(),
    /** On `see_desk` after a badge read that was not accepted. */
    staffNote: z.enum(['not_accepted', 'locked']).optional(),
    handoff: z
      .strictObject({
        id: IdSchema,
        /** A QR for `/h/{token}` on this site: https, or http on a loopback host (local dev and e2e). */
        url: z
          .url({ protocol: /^https?$/ })
          .max(512)
          .refine((u) => {
            const { protocol, hostname } = new URL(u);
            return protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
          }),
        expiresAt: TimestampSchema,
      })
      .optional(),
  })
  .refine(matchesReceiptOffer, {
    path: ['receiptLocator'],
    message: 'Expected a matching receipt offer.',
  })
  .refine(
    (view) =>
      !view.receiptOffer ||
      (view.screen === 'welcome' &&
        view.card?.band === 'in' &&
        !view.handoff &&
        !view.maskedEmail &&
        !view.approval &&
        !view.rows &&
        !view.hostName),
    { path: ['receiptOffer'], message: 'Only a new arrival can offer a receipt.' },
  );
export type KioskView = z.infer<typeof KioskViewSchema>;

/** `GET /scan/kiosk/config`: the privacy boundary. Screen settings and agreement words only: no staff name, role, reason, CIDR, retention, member data or template id; accepted passes only as `ScreenInfo`. */
export const KioskConfigSchema = z.strictObject({
  /** The device's name, such as "Kiosk 1", for the staff PIN card. */
  name: PlainLineSchema(80),
  mode: ModeSchema,
  timeZone: z.string().max(64),
  /** Reloads the kiosk when it changes (the `0052` trigger). */
  configEpoch: z.number().int().min(0),
  entries: KioskDeviceSettingsSchema.shape.entries,
  findMeKinds: KioskDeviceSettingsSchema.shape.findMeKinds,
  direction: KioskDirectionSchema,
  hours: SessionHoursSchema.nullable(),
  staffedHours: SessionHoursSchema.nullable(),
  idle: KioskDeviceSettingsSchema.shape.idle,
  help: KioskDeviceSettingsSchema.shape.help,
  walkIn: z
    .strictObject({
      fields: WalkInSettingsSchema.shape.fields,
      handoff: WalkInSettingsSchema.shape.handoff,
      agreements: z.array(KioskAgreementTextSchema).max(5),
    })
    .nullable(),
  /** The host picker shows. */
  hostPicker: z.boolean(),
  /** Help requests can be answered: the plan includes approvals, or the org is in test mode (K-D20). */
  helpConnected: z.boolean(),
  nfcReader: NfcReaderSettingsSchema,
  /** The Lobby plays the verdict cue. */
  sound: z.boolean(),
  brightness: BrightnessSettingsSchema.optional(),
  /** Higher than the device's stored one: forget the pinned reader. */
  readerEpoch: z.number().int().min(0),
  /** Accepted here and How to scan modules (`ways` is `kioskWaysOf`). Unreadable is absent. */
  screen: KioskScreenReadSchema,
  ...DeviceTypeStateSchema.shape,
});
export type KioskConfig = z.infer<typeof KioskConfigSchema>;
/** What the kiosk client parses: unknown keys are dropped, so a newer server never blanks an older kiosk. */
export const KioskConfigReadSchema = z.object({
  ...KioskConfigSchema.shape,
  walkIn: z.object(KioskConfigSchema.shape.walkIn.unwrap().shape).nullable(),
  /** An older server sends none: silent. */
  sound: z.boolean().catch(false),
  /** An older server sends none, and an unreadable blob reads as absent: the defaults. */
  brightness: BrightnessSettingsReadSchema.optional().catch(undefined),
});

/** `POST /scan/kiosk/heartbeat` every 30 s. The screen is the current one or `home`; never PII. */
export const KioskHeartbeatSchema = z.strictObject({
  screen: z.union([KioskScreenSchema, z.literal('home')]),
  /** Chromium only; an iPad sends none. */
  battery: z
    .strictObject({ pct: z.number().int().min(0).max(100), charging: z.boolean() })
    .optional(),
  camera: KioskCameraSchema,
  /** The reader's state; the server stamps `reportedAt` and stores it in `scan_kiosk_status.nfc_reader`. */
  nfcReader: NfcReaderStatusSchema.omit({ reportedAt: true }).optional(),
  applied: AppliedTypeSchema.optional(),
});
export const KioskHeartbeatResultSchema = z.strictObject({
  configEpoch: z.number().int().min(0),
  paused: z.boolean(),
  ...DeviceTypeStateSchema.shape,
});

/** Bodies, each answered with a `KioskView` padded to a 400 ms floor. */
export const KioskLookupSchema = z.strictObject({
  kind: KioskFindMeKindSchema,
  value: z.string().trim().min(1).max(254),
  direction: z.literal('out').optional(),
});

/** Kiosk-only codes. `FEATURE_NOT_INCLUDED` is the platform's. `KIOSK_NOT_ALLOWED` is in `scan-help.ts`. */
export const KIOSK_ERROR_STATUS = { KIOSK_NETWORK: 403, KIOSK_TOO_MANY_LOOKUPS: 429 } as const;

/** `GET …/kiosk-status`: the live mirror for admin. */
/** What a kiosk's PIN lock is spent on: its own counters, the org-wide kiosk counter, or nothing. */
export const KioskPinLockScopeSchema = z.enum(['device', 'org']).nullable();

export const KioskStatusSchema = z.strictObject({
  screen: z.union([KioskScreenSchema, z.literal('home')]).nullable(),
  at: TimestampSchema.nullable(),
  battery: z
    .strictObject({ pct: z.number().int().min(0).max(100), charging: z.boolean() })
    .nullable(),
  camera: KioskCameraSchema.nullable(),
  nfcReader: NfcReaderStatusSchema.nullable(),
  /** Today in the session or org zone, by path (`scans.via`). */
  today: z.strictObject({
    pass: z.number().int().min(0),
    findMe: z.number().int().min(0),
    code: z.number().int().min(0),
    walkIn: z.number().int().min(0),
    group: z.number().int().min(0),
    leaving: z.number().int().min(0),
  }),
  help: z.strictObject({
    opened: z.number().int().min(0),
    medianAnswerS: z.number().int().min(0).nullable(),
  }),
  misses: z.strictObject({ today: z.number().int().min(0), locked: z.boolean() }),
  /** Staff sign-in is refused for wrong PINs; an admin can clear it. */
  pinLocked: z.boolean(),
  /** What is spent: this kiosk's own budget (`device`, which wins) or the org-wide kiosk counter (`org`). */
  pinLockScope: KioskPinLockScopeSchema,
});
export type KioskStatus = z.infer<typeof KioskStatusSchema>;
