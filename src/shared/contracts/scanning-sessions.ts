import { z } from 'zod';
import { isStaffDeviceRole } from '../scan-roles.ts';
import { verdictLineIssue } from '../verdict-words.ts';
import { IdSchema, ModeSchema, PlainLineSchema, pageOf, TimestampSchema } from './common.ts';
import { NfcReaderSettingsSchema, NfcReaderStatusSchema } from './nfc-reader.ts';
import { SessionTagRulesSchema } from './nfc-tags.ts';
import {
  ScanApprovalSchema,
  ScannerSettingsSchema,
  ScanReasonSchema,
  ScanRecordMethodSchema,
  TimeZoneSchema,
} from './scan.ts';
import { HoursSpanSchema, SESSION_DEVICE_CAP, ZoneIdsSchema } from './scan-access.ts';
import { ScanCameraSettingSchema, ScanIdentifySettingSchema } from './scan-base.ts';
import { SessionVerdictSchema } from './scan-customer-display.ts';
import {
  CreatableDeviceRoleSchema,
  ReportedScanDeviceCapabilitiesSchema,
  ScanDeviceCapabilitiesSchema,
  ScanInputPinSchema,
  ScanSurfaceChoiceSchema,
  ScanSurfaceSchema,
  StaffDeviceFieldsSchema,
  staffDeviceFieldsValid,
} from './scan-device.ts';
import { AppliedTypeSchema, DeviceTypeEmittedSchema } from './scan-device-type.ts';
import { RequirePracticeSchema } from './scan-practice.ts';
import { AdmitsSchema, DeviceRoleSchema } from './scanners.ts';
import { ScanDeviceOverridesWriteSchema } from './scanning-device-overrides-write.ts';

export {
  CreatableDeviceRoleSchema,
  type NativeScannerCapabilities,
  NativeScannerCapabilitiesSchema,
  type ReportedScanDeviceCapabilities,
  ReportedScanDeviceCapabilitiesSchema,
  type ScanDeviceCapabilities,
  ScanDeviceCapabilitiesSchema,
  type ScanInputPin,
  ScanInputPinSchema,
  type ScanSurface,
  type ScanSurfaceChoice,
  ScanSurfaceChoiceSchema,
  ScanSurfaceSchema,
} from './scan-device.ts';

/** Admission, staff rights, accepted passes and time zone always belong to the session. */
export const ScanDeviceOverridesSchema = ScannerSettingsSchema.pick({
  flow: true,
  reader: true,
  direction: true,
  lookup: true,
  showPhoto: true,
  monitorAudience: true,
  appearance: true,
  display: true,
})
  .extend({
    follows: z.array(IdSchema).min(1).max(SESSION_DEVICE_CAP).optional(), // absent: all
    identify: ScanIdentifySettingSchema.optional(), // absent: the session's
    camera: ScanCameraSettingSchema.optional(), // absent: the session's
  })
  .partial()
  .strict();
export type ScanDeviceOverrides = z.infer<typeof ScanDeviceOverridesSchema>;
/** What a customer screen says. Each field is optional; the defaults are in `copy/scan-customer.ts`. */
export const SessionCustomerSettingsSchema = z.strictObject({
  welcome: PlainLineSchema(40).optional(),
  /** Read as `verdict.words.desk` when that is absent; write `verdict.words.desk`. Kept one release. Linted as the desk word. */
  refusedLine: PlainLineSchema(40)
    .superRefine((line, ctx) => {
      const issue = verdictLineIssue(line, 'desk', 40);
      if (issue) ctx.addIssue({ code: 'custom', message: issue });
    })
    .optional(),
  verdict: SessionVerdictSchema.optional(),
  greet: z.boolean().optional(),
  showReady: z.boolean().optional(),
  showDraft: z.boolean().optional(),
});
export type SessionCustomerSettings = z.infer<typeof SessionCustomerSettingsSchema>;
/** `display` is not a precedence level for a session (§9.3): a device field and the setup default only. */
export const ScanningSessionSettingsSchema = ScannerSettingsSchema.omit({ display: true }).extend({
  customer: SessionCustomerSettingsSchema.optional(),
  /** The assign rights of every device, plus the session's tag level (absent: the org's). */
  tags: SessionTagRulesSchema.optional(),
});
export const ScanningSessionStatusSchema = z.enum(['active', 'paused', 'ended']);
const DateKeySchema = z.string().refine((v) => {
  const [y = 0, m = 0, d = 0] = v.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}, 'Use a date like 2026-12-25.');
/** Dated exceptions, in the session's zone: no spans is closed all day, else that date's own hours. */
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Sorted by start, none overlapping (an end at or before its start runs past midnight). */
function orderedSpans(spans: string[]): boolean {
  let prevEnd = -1;
  for (const s of spans) {
    const start = minutesOf(s);
    const end = minutesOf(s.slice(6));
    if (start < prevEnd) return false;
    prevEnd = end <= start ? end + 1440 : end;
  }
  return true;
}
export const SessionDatesSchema = z
  .record(
    DateKeySchema,
    z.array(HoursSpanSchema).max(4).refine(orderedSpans, 'Sort spans by start; none overlap.'),
  )
  .refine((dates) => Object.keys(dates).length <= 60, 'At most 60 closed dates.');
const DaySpans = z.array(HoursSpanSchema).min(1).max(4).optional();
/** When an active session scans, by the session's own clock. At least one span, none empty. */
export const SessionHoursSchema = z
  .strictObject({
    mon: DaySpans,
    tue: DaySpans,
    wed: DaySpans,
    thu: DaySpans,
    fri: DaySpans,
    sat: DaySpans,
    sun: DaySpans,
    dates: SessionDatesSchema.optional(),
  })
  .refine((hours) => {
    const { dates, ...week } = hours;
    const weekly = Object.values(week).flat();
    const spans = [...weekly, ...Object.values(dates ?? {}).flat()];
    return weekly.length > 0 && spans.every((s) => s !== undefined && s.slice(0, 5) !== s.slice(6));
  }, 'Add at least one span; start and end differ.');
export type SessionHours = z.infer<typeof SessionHoursSchema>;
/** A manual override of the hours until `until` (an instant); `source` is absent on older holds. */
export const SessionHoldSchema = z.strictObject({
  state: z.enum(['open', 'closed']),
  until: TimestampSchema,
  source: z.enum(['console', 'door']).optional(),
});
export type SessionHold = z.infer<typeof SessionHoldSchema>;
/** Computed by the server at read time; ignores `status`, which stays the master switch. */
export const SessionWindowSchema = z.object({
  open: z.boolean(),
  by: z.enum(['always', 'hours', 'hold']),
  opensAt: TimestampSchema.nullable(),
  closesAt: TimestampSchema.nullable(),
});
export type SessionWindow = z.infer<typeof SessionWindowSchema>;
export const ScanningSessionSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  orgName: z.string(),
  mode: ModeSchema,
  name: PlainLineSchema(80),
  status: ScanningSessionStatusSchema,
  accepts: AdmitsSchema.nullable(),
  settings: ScanningSessionSettingsSchema,
  /** Access zones this session checks. Absent from servers that predate zones. */
  zoneIds: ZoneIdsSchema.optional(),
  timeZone: TimeZoneSchema,
  /** Absent from servers that predate session hours; null: always open. */
  hours: SessionHoursSchema.nullable().optional(),
  /** The stored schedule no longer parses, so the session stays closed until it is saved again. */
  hoursInvalid: z.literal(true).optional(),
  /** The hold in force, if any. */
  hold: SessionHoldSchema.nullable().optional(),
  window: SessionWindowSchema.optional(),
  /** Devices may ask another device's staff to approve (`scanning.approvals`). Default on. */
  remoteApprovals: z.boolean(),
  /** Whether staff must practise before signing in. Default offer. */
  requirePractice: RequirePracticeSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  deviceCount: z.number().int(),
  onlineCount: z.number().int(),
  today: z.number().int(),
  /** Set once archived: hidden from the default list and read-only until restored. */
  archivedAt: TimestampSchema.nullable().optional(),
  /** The later of the last change and the newest device check-in. */
  lastActivityAt: TimestampSchema.optional(),
});
export type ScanningSession = z.infer<typeof ScanningSessionSchema>;
export const ScanningSessionListSchema = pageOf(ScanningSessionSchema);
export const CreateScanningSessionSchema = z.strictObject({
  orgId: IdSchema,
  name: PlainLineSchema(80),
  timeZone: TimeZoneSchema,
  accepts: AdmitsSchema.nullable().default(null),
  settings: ScanningSessionSettingsSchema.partial().optional(),
  zoneIds: ZoneIdsSchema.optional(),
  hours: SessionHoursSchema.nullable().optional(),
});
/** Close now, Open now (until at most 24 h ahead; default by the schedule) or Back to hours. */
export const SessionHoldRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('close'), revision: TimestampSchema.optional() }),
  z.strictObject({
    action: z.literal('open'),
    until: TimestampSchema.optional(),
    revision: TimestampSchema.optional(),
  }),
  z.strictObject({ action: z.literal('clear'), revision: TimestampSchema.optional() }),
]);
/** A Manager opens the session early from the scanner: signed in as one, or with a manager code. */
export const ScanSessionOpenNowSchema = z.strictObject({
  until: TimestampSchema.optional(),
  approval: ScanApprovalSchema.optional(),
});
export const ScanSessionOpenedSchema = z.object({ window: SessionWindowSchema });
export const ScanningDeviceSchema = z.object({
  id: IdSchema,
  sessionId: IdSchema,
  name: z.string(),
  deviceRole: DeviceRoleSchema,
  /** A Staff device's layout choice and what it resolved to; null on every other kind. */
  surface: ScanSurfaceChoiceSchema.nullable(),
  effectiveSurface: ScanSurfaceSchema.nullable(),
  /** Derived from `allowedTypes` (`allowedSurfacesOf`) until the resolver takes types (T2). */
  allowedSurfaces: z.array(ScanSurfaceSchema).optional(),
  ...DeviceTypeEmittedSchema.shape,
  /** A Staff device's pinned input mode; null on every other kind. Absent from an older server: `auto`. */
  input: ScanInputPinSchema.nullable().optional(),
  ...StaffDeviceFieldsSchema.shape,
  overrides: ScanDeviceOverridesSchema,
  /** No `display` here: a session device has no setup-default level (NX14 adds it). */
  settings: ScannerSettingsSchema.omit({ display: true }),
  /** A kiosk's own settings (`KioskDeviceSettingsSchema`, scan-kiosk.ts); absent on every other device. */
  kiosk: z.record(z.string(), z.unknown()).nullable().optional(),
  /** A customer or monitor screen's allowed networks (D07-05); absent on every other device. Empty: any. Null: stored but unreadable, the screen is refused until a list is saved. */
  screenNetwork: z.array(z.string()).nullable().optional(),
  capabilities: ScanDeviceCapabilitiesSchema.nullable(),
  /** The external NFC reader setting and its last report (NR8 fills them); absent until the server sends them. */
  nfcReader: NfcReaderSettingsSchema.optional(),
  nfcReaderStatus: NfcReaderStatusSchema.nullable().optional(),
  readerEpoch: z.number().int().min(0).optional(),
  reportedAt: TimestampSchema.nullable(),
  paired: z.boolean(),
  online: z.boolean(),
  revoked: z.boolean(),
  lastSeenAt: TimestampSchema.nullable(),
  updatedAt: TimestampSchema,
  configRevision: TimestampSchema,
  signIn: z.enum(['paired', 'admin']),
  adminName: z.string().nullable(),
});
export type ScanningDevice = z.infer<typeof ScanningDeviceSchema>;
export const SessionActivitySchema = z.object({
  items: z
    .array(
      z.object({
        id: IdSchema,
        at: TimestampSchema,
        deviceId: IdSchema,
        deviceName: z.string(),
        passId: IdSchema.nullable(),
        title: z.string().nullable(),
        outcome: z.enum(['ok', 'heads_up', 'refused', 'undone']),
        direction: z.enum(['in', 'out']).nullable(),
        /** The scan to undo or let in: the row's id when the viewer may see its pass, else null. */
        scanId: IdSchema.nullable().default(null),
        reason: ScanReasonSchema.nullable().default(null),
        /** Who was signed in on the device. Desk and Manager viewers only. */
        staff: z.string().nullable().default(null),
        method: ScanRecordMethodSchema.nullable().default(null),
        /** The viewing device may undo this scan now: its own, inside the undo window. */
        undoable: z.boolean().default(false),
        /** Passes one group request checked in, on the group's anchor row. */
        groupSize: z.number().int().min(2).nullable().default(null),
      }),
    )
    .max(50),
});
export const ScanningSessionDetailSchema = ScanningSessionSchema.extend({
  devices: z.array(ScanningDeviceSchema),
  activity: SessionActivitySchema.shape.items.default([]),
});
const STAFF_KEYS = ['surface', 'input', 'nfcReader', ...Object.keys(StaffDeviceFieldsSchema.shape)];
const staffOnly = (d: Record<string, unknown>) =>
  isStaffDeviceRole(d.deviceRole) || STAFF_KEYS.every((key) => d[key] === undefined);
const STAFF_ONLY = 'A layout, owner, sign-in ceiling, alerts and coverage are for a Staff device.';
const PERSONAL = 'A Personal device names its person; a Shared one names nobody.';
export const CreateScanningDeviceSchema = z
  .strictObject({
    /** Absent: the server picks a free name from the session's. */
    name: PlainLineSchema(40).optional(),
    /** Absent: a Staff device. */
    deviceRole: CreatableDeviceRoleSchema.default('scan'),
    /** A Staff device only. Absent: Handheld. A write never takes `auto`; reads still can. */
    surface: ScanSurfaceSchema.optional(),
    /** A Staff device only. Absent: `auto`. */
    input: ScanInputPinSchema.optional(),
    /** A Staff device only. Absent: the role default. */
    nfcReader: NfcReaderSettingsSchema.optional(),
    ...StaffDeviceFieldsSchema.shape,
    overrides: ScanDeviceOverridesWriteSchema.default({}),
  })
  .refine(staffOnly, STAFF_ONLY)
  .refine(staffDeviceFieldsValid, PERSONAL);
/** No defaults: a name-only edit keeps the kind, the layout and the overrides. The kind never changes. */
export const UpdateScanningDeviceSchema = z
  .strictObject({
    name: PlainLineSchema(40).optional(),
    surface: ScanSurfaceSchema.optional(),
    /** A Staff device only. Absent: unchanged. */
    input: ScanInputPinSchema.optional(),
    /** A Staff device only. Absent: unchanged. */
    nfcReader: NfcReaderSettingsSchema.optional(),
    ...StaffDeviceFieldsSchema.shape,
    overrides: ScanDeviceOverridesWriteSchema.optional(),
    revision: TimestampSchema.optional(),
  })
  // The full rule needs the stored row: the server checks the merged device.
  .refine((d) => d.ownership !== 'shared' || !d.personalStaffId, PERSONAL);
export const DevicePairingSchema = z.object({
  code: z.string(),
  url: z.string(),
  expiresAt: TimestampSchema,
});
export const CreatedScanningDeviceSchema = ScanningDeviceSchema.extend({
  pairing: DevicePairingSchema.nullable(),
});
export const JoinAdminScanningSessionSchema = z.strictObject({
  sessionId: IdSchema,
  deviceKey: z.uuid(),
});
export const ScanWorkspaceSchema = z.object({
  session: ScanningSessionSchema,
  device: ScanningDeviceSchema.extend({
    overrides: ScanDeviceOverridesSchema.omit({ follows: true }),
  }),
});
export type ScanWorkspace = z.infer<typeof ScanWorkspaceSchema>;
export const ReportScanDeviceSchema = z.object({
  capabilities: ReportedScanDeviceCapabilitiesSchema,
  scope: z.object({ orgId: IdSchema, setupId: IdSchema, timeZone: TimeZoneSchema }).optional(),
  applied: AppliedTypeSchema.optional(),
});
