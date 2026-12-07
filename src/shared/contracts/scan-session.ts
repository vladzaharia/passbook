import { z } from 'zod';
import { RosterRefuseSchema } from './accepted-codes.ts';
import { SessionLevelsSchema, StaffAssuranceSchema } from './assurance.ts';
import { IdSchema, ModeSchema, pageOf, TimestampSchema } from './common.ts';
import { BrandingImageSchema, OrgBrandingSchema } from './orgs.ts';
import { QuadRosterTagSchema } from './quad-code.ts';
import {
  CodeFormatSchema,
  ScanActionKindSchema,
  ScanAdminScopeSchema,
  ScanCountsSchema,
  ScannerSettingsSchema,
  ScanOutcomeSchema,
  ScanReasonSchema,
  ScanRecordOutcomeSchema,
  ScanRoleSchema,
  ScanValueSchema,
  UuidV7Schema,
} from './scan.ts';
import { ScanTypeCountSchema } from './scan-admit.ts';
import { ScanCameraSettingSchema } from './scan-base.ts';
import { ScanBatchItemSchema } from './scan-batch-item.ts';
import * as seal from './scan-batch-seal.ts';
import { DeviceTypeStateSchema } from './scan-device-type.ts';
import { NOTE_SUGGESTION_CAP, NoteSchema } from './scan-history.ts';
import { ScanIdentifyAccessSchema } from './scan-identify.ts';
import { ScanSessionHelpShape } from './scan-session-help.ts';
import { ScanSessionScreenShape } from './scan-session-screen.ts';
import { DeviceRoleSchema, ScannerKindSchema } from './scanners.ts';
import { ScanWorkspaceSchema } from './scanning-sessions.ts';
import { ScanRosterTagShape } from './tag-records.ts';

/** The device API's session, pairing, staff, lookup, recent, summary and offline shapes (SA 4.2). */

const SessionTemplateSchema = z.object({
  id: IdSchema,
  name: z.string(),
  style: z.string(),
  formats: z.array(CodeFormatSchema),
  actions: z.array(z.object({ id: z.string(), label: z.string(), kind: ScanActionKindSchema })),
});
const SessionStaffSchema = z.object({ id: IdSchema, name: z.string(), role: ScanRoleSchema });
/** The signed-in person; `pinResetRequired` while their PIN must be replaced before they go on. */
const SignedInStaffSchema = SessionStaffSchema.extend({
  pinResetRequired: z.literal(true).optional(),
  /** Level, how they signed in and any step-up: from the server's facts, never the client's. */
  assurance: StaffAssuranceSchema.optional(),
  /** This person's camera default; null or absent follows the device. Their own last choice on the device wins. */
  cameraDefault: ScanCameraSettingSchema.nullable().optional(),
});

/** Before sign-in only a role that can approve is named (manager, desk); anyone else's duties stay hidden. */
const RosterStaffSchema = SessionStaffSchema.extend({ role: ScanRoleSchema.optional() });

/** `GET /scan/staff?q=`: people matching a name, when the sign-in roster was cut. */
export const ScanStaffSearchSchema = pageOf(RosterStaffSchema);

export const ScanBrandingSchema = z.strictObject({
  accent: OrgBrandingSchema.shape.accent.unwrap().nullable(),
  logo: BrandingImageSchema.nullable(),
});
export type ScanBranding = z.infer<typeof ScanBrandingSchema>;

export const PausedByRoleSchema = z.enum([...ScanRoleSchema.options, 'admin']);
export type PausedByRole = z.infer<typeof PausedByRoleSchema>;

export const ScanInputFactsSchema = z.object({
  /** `nfc` entitlement at least `basic`: tag taps. */
  nfc: z.boolean().optional(),
  /** Same entitlement: external NFC readers deliver tag reads. */
  externalReaders: z.boolean().optional(),
});
export type ScanInputFacts = z.infer<typeof ScanInputFactsSchema>;

export const ScanSessionSchema = z.object({
  workspace: ScanWorkspaceSchema.nullable().optional(),
  offlineSeal: seal.OfflineSealKeySchema.optional(),
  principal: z.enum(['scanner', 'admin']),
  state: z.enum(['ready', 'staff_required', 'not_open', 'closed', 'unassigned']),
  branding: ScanBrandingSchema.optional(),
  /** Who paused this device, by role; null or absent when unknown or not paused. */
  pausedBy: PausedByRoleSchema.nullable().optional(),
  scanner: z
    .object({
      id: IdSchema,
      name: z.string(),
      kind: ScannerKindSchema,
      deviceRole: DeviceRoleSchema,
      mode: ModeSchema,
      orgId: IdSchema,
      orgName: z.string(),
      timeZone: z.string(),
      settings: ScannerSettingsSchema,
      ...DeviceTypeStateSchema.shape,
    })
    .nullable(),
  admin: z
    .object({ name: z.string(), orgs: z.array(z.object({ id: IdSchema, name: z.string() })) })
    .nullable(),
  event: z
    .object({
      id: IdSchema,
      name: z.string(),
      opensAt: TimestampSchema,
      closesAt: TimestampSchema,
      timeZone: z.string(),
      reentry: z.boolean(),
      /** The event's staff note: Start panel, heads_up and refused. */
      note: z.string().max(140).nullable(),
    })
    .nullable(),
  templates: z.array(SessionTemplateSchema),
  formats: z.array(CodeFormatSchema),
  staff: SignedInStaffSchema.nullable(),
  /** The org's minimums; with `badges`, whether staff badges are on. */
  levels: SessionLevelsSchema.optional(),
  badges: z.boolean().optional(),
  /** Set while nobody is signed in after a remote sign-out: the first name of who ended it, and when. */
  staffEnded: z.object({ by: z.string(), at: TimestampSchema }).nullable().optional(),
  /** Only when staff sign-in is on. */
  staffList: z.array(RosterStaffSchema).nullable(),
  /** The roster was cut: search it with `GET /scan/staff?q=`. */
  staffTruncated: z.boolean().optional(),
  approvals: z.boolean(),
  csrfToken: z.string().nullable(),
  undoWindowMinutes: z.number().int(),
  counts: ScanCountsSchema,
  /** The effective Identify access for this device and the signed-in person. Absent: off. */
  identify: ScanIdentifyAccessSchema.optional(),
  /** The org's one-tap note chips (`scan.noteSuggestions`). */
  noteSuggestions: z.array(NoteSchema).max(NOTE_SUGGESTION_CAP).optional(),
  /** The org's `scan.resultFrame`; the device's `settings.resultFrame` overrides it (`resultFrameOf`). */
  resultFrame: z.boolean().optional(),
  /** What the org's plan allows as input; an absent field means allowed. `false` hides the control. */
  inputs: ScanInputFactsSchema.optional(),
  ...ScanSessionScreenShape,
  ...ScanSessionHelpShape,
});
export type ScanSession = z.infer<typeof ScanSessionSchema>;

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
/** `POST /scan/staff/pin`: the server's new PIN for the signed-in person, shown once, while a reset is required. */
export const ScanStaffNewPinSchema = z.object({
  pin: z.string().regex(/^\d{6}$/),
  session: ScanSessionSchema,
});
export const ScanLookupRequestSchema = z.object({
  q: z.string().trim().min(1).max(120),
  scope: ScanAdminScopeSchema.optional(),
});
export const ScanLookupRowSchema = z.object({
  passId: IdSchema,
  title: z.string(),
  subtitle: z.string().nullable(),
  templateName: z.string(),
  status: z.enum(['active', 'voided', 'expired', 'removed']),
  maskedEmail: z.string().nullable(),
  /** Only when the template's display sets `photo` and its minRole admits the actor's role. */
  photoUrl: z.string().nullable(),
  doorState: z.enum(['in', 'out']).nullable(),
  lastScanAt: TimestampSchema.nullable(),
  /** Every digital channel is off: its code is refused at the door; staff check ID. */
  channelsOff: z.boolean().optional(),
});
export const ScanLookupResultSchema = z.object({
  items: z.array(ScanLookupRowSchema).max(10),
  more: z.boolean(),
});
export const ScanRecentSchema = z.object({
  items: z
    .array(
      z.object({
        scanId: IdSchema,
        at: TimestampSchema,
        outcome: ScanRecordOutcomeSchema,
        reason: ScanReasonSchema.nullable(),
        actionLabel: z.string(),
        title: z.string().nullable(),
        value: ScanValueSchema.nullable(),
        undoable: z.boolean(),
      }),
    )
    .max(20),
});
export const ScanSummarySchema = z.object({
  from: TimestampSchema,
  to: TimestampSchema,
  total: z.number().int(),
  ok: z.number().int(),
  headsUp: z.number().int(),
  refused: z.number().int(),
  undone: z.number().int(),
  byAction: z.array(
    z.object({
      actionId: z.string(),
      label: z.string(),
      count: z.number().int(),
      amount: z.number(),
    }),
  ),
  firstAt: TimestampSchema.nullable(),
  lastAt: TimestampSchema.nullable(),
  scope: z.enum(['device', 'session']).default('device'),
  timeZone: z.string().nullable().default(null),
  /** Local hours with scans, oldest first; the repeated hour of a clock change is two buckets. */
  byHour: z
    .array(
      z.object({
        start: TimestampSchema,
        label: z.string(),
        count: z.number().int(),
        refused: z.number().int(),
      }),
    )
    .default([]),
  /** Money and stock moved by value actions that ran and were not undone. */
  byValue: z
    .array(
      z.object({
        kind: z.enum(['add', 'take', 'set', 'use_up']),
        count: z.number().int(),
        amount: z.number(),
      }),
    )
    .default([]),
  byReason: z.array(z.object({ reason: z.string(), count: z.number().int() })).default([]),
  /** Done scans by pass type; the rows sum to `ok`. */
  byType: z.array(ScanTypeCountSchema).default([]),
  /** Session scope only. */
  byStaff: z
    .array(
      z.object({
        staffId: z.string().nullable(),
        name: z.string().nullable(),
        count: z.number().int(),
        overrides: z.number().int(),
        refused: z.number().int(),
      }),
    )
    .default([]),
  /** The count and the 20 latest, for the next person to read at handover. */
  overrides: z
    .object({
      count: z.number().int(),
      latest: z.array(
        z.object({
          scanId: z.string(),
          at: TimestampSchema,
          staffName: z.string().nullable(),
          approvedBy: z.string().nullable(),
          approvedFor: z.string().nullable().optional(),
          reason: z.string().nullable(),
        }),
      ),
    })
    .default({ count: 0, latest: [] }),
});
export const ScanSummaryScopeSchema = z.enum(['device', 'session']);

// v2: offline roster and batch sync.
export const ScanRosterSchema = z.object({
  entries: z.array(
    z.object({
      h: z.string().regex(/^[0-9a-f]{32}$/),
      status: z.enum(['active', 'voided', 'removed']),
      state: z.enum(['in', 'out']).nullable(),
      /** `in` counts for one venue day (a daily check-in), not for good. */
      day: z.boolean().optional(),
      /** A delta only: the pass left the session's scope, so the device deletes the hash instead of storing it. */
      gone: z.boolean().optional(),
      /** The kinds this entry refuses on this device (`accepted-codes.ts`); absent: all accepted. */
      refuse: RosterRefuseSchema.optional(),
      /** Ordinal within this response, shared by the entries of one pass (phone code, paper code): a door admits them as one. */
      g: z
        .string()
        .regex(/^[0-9]{1,6}$/)
        .optional(),
      /** Static passes only: HMAC(quadKey, QuadCode), 6 hex. Typed quads match it offline as "listed", never as a verified pass. */
      q: QuadRosterTagSchema.optional(),
    }),
  ),
  cursor: z.string().nullable(),
  asOf: TimestampSchema,
  validUntil: TimestampSchema,
  /** Keyed MAC of the window, session and scope. The device echoes it on `batch`. */
  sig: z.string().max(64).optional(),
  /** This device's key for `q` (base64url, 32 bytes). One per roster epoch; never sent to a kiosk. */
  quadKey: z.string().max(64).optional(),
  ...ScanRosterTagShape,
});
/** The roster window a device decided under. The server checks `sig` and holds `clientTs` to it. */
export const ScanRosterStampSchema = z.object({
  asOf: TimestampSchema,
  validUntil: TimestampSchema,
  sig: z.string().max(64),
});
export const ScanBatchRequestSchema = z.object({
  items: z.array(ScanBatchItemSchema).min(1).max(50),
  roster: ScanRosterStampSchema.optional(),
});
export const ScanBatchResultSchema = z.object({
  items: z.array(
    z.object({
      idempotencyKey: UuidV7Schema,
      outcome: ScanOutcomeSchema,
      /** The door let this in and the server did not. */
      conflict: z.boolean().optional(),
      unreadable: z.boolean().optional(),
    }),
  ),
});
