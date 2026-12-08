import { z } from 'zod';
import { AcceptedCodesSchema } from './accepted-codes.ts';
import {
  IdSchema,
  ModeSchema,
  PageQuerySchema,
  PlainLineSchema,
  pageOf,
  TimestampSchema,
} from './common.ts';
import {
  ScanMethodSchema,
  ScannerSettingsSchema,
  ScannerSettingsWriteSchema,
  ScanReasonSchema,
  ScanRecordKindSchema,
  ScanRecordMethodSchema,
  ScanRecordOutcomeSchema,
  ScanRoleSchema,
  TimeZoneSchema,
} from './scan.ts';
import { BadgeStateSchema } from './scan-badge-state.ts';
import { ScanCameraSettingSchema } from './scan-base.ts';
import { ScanRecordSchema } from './scanners-records.ts';

export const ScannerKindSchema = z.enum(['device', 'terminal', 'display']);
/** What the device does: scan (a Staff device), face a customer, watch scans, or serve guests (a kiosk). A display never scans. */
export const DeviceRoleSchema = z.enum(['scan', 'customer', 'monitor', 'kiosk']);
/** What a scanner row takes: one event or a list of templates. */
export const ScannerAcceptsSchema = z.union([
  z.object({ eventId: IdSchema }),
  z.object({ templateIds: z.array(IdSchema).min(1).max(100) }),
]);
/** Pass types and events in any mix, at least one. A session stores a mix in this form. */
const AdmitsListsSchema = z
  .object({
    templateIds: z.array(IdSchema).max(100),
    eventIds: z.array(IdSchema).max(10),
  })
  .refine((a) => a.templateIds.length + a.eventIds.length > 0, {
    message: 'Choose a pass type or an event.',
  });
/** What a session admits; null elsewhere admits any pass type. Parses the older one-shape form too; a body naming both lists is read as the mix. */
export const AdmitsSchema = z.union([AdmitsListsSchema, ...ScannerAcceptsSchema.options]);
export type AdmitsInput = z.infer<typeof AdmitsSchema>;
/** Template entries and events' templates together name at most this many. */
export const ADMITS_TEMPLATE_CAP = 100;
export type Admits = { templateIds: string[]; eventIds: string[] };
/** Either form as the stored lists, without repeats. */
export const admitsOf = (value: AdmitsInput): Admits => ({
  templateIds: 'templateIds' in value ? [...new Set(value.templateIds)] : [],
  eventIds:
    'eventIds' in value ? [...new Set(value.eventIds)] : 'eventId' in value ? [value.eventId] : [],
});
/** The older one-shape form when the lists fit it, so single-shape readers keep working. */
export function admitsWire(admits: Admits): AdmitsInput {
  const [only] = admits.eventIds;
  if (only !== undefined && admits.eventIds.length === 1 && admits.templateIds.length === 0)
    return { eventId: only };
  if (admits.eventIds.length === 0 && admits.templateIds.length > 0)
    return { templateIds: admits.templateIds };
  return admits;
}
export const ScannerSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  mode: ModeSchema,
  kind: ScannerKindSchema,
  deviceRole: DeviceRoleSchema,
  ownership: z.enum(['shared', 'personal']).optional(),
  personalStaffId: IdSchema.nullable().optional(),
  name: z.string(),
  /** A session device shows its session's admits (events and templates). Null: a display, every template (`acceptAllTemplates`) or nothing. */
  accepts: AdmitsSchema.nullable(),
  settings: ScannerSettingsSchema,
  /** True when the stored settings could not be read and `settings` shows the defaults. */
  settingsInvalid: z.boolean().optional(),
  timeZone: z.string(),
  status: z.enum(['not_paired', 'paired', 'revoked']),
  online: z.boolean(),
  pairedAt: TimestampSchema.nullable(),
  pairedLabel: z.string().nullable(),
  lastSeenAt: TimestampSchema.nullable(),
  expiresAt: TimestampSchema.nullable(),
  /** `name` is null for an API key: keys get ids, not staff names. */
  staff: z.object({ id: IdSchema, name: z.string().nullable() }).nullable(),
  today: z.number().int(),
  createdAt: TimestampSchema,
});
export type ScannerDto = z.infer<typeof ScannerSchema>;
/** A revoke also says how many active tags the device keyed: they stay readable by whoever holds its keys. */
const KeyedTagsSchema = z.number().int().nonnegative();
export const RevokedScannerSchema = ScannerSchema.extend({
  keyedTags: KeyedTagsSchema,
});
/** The mode comes from the console's current mode, never from the body. */
export const CreateScannerSchema = z.object({
  orgId: IdSchema,
  name: PlainLineSchema(40),
  /** Creating a display is a later stream; widening this enum is additive. */
  kind: z.enum(['device', 'terminal']),
  accepts: ScannerAcceptsSchema,
  settings: ScannerSettingsWriteSchema.partial().optional(),
  timeZone: TimeZoneSchema,
});
export const UpdateScannerSchema = z.object({
  name: PlainLineSchema(40).optional(),
  accepts: ScannerAcceptsSchema.optional(),
  settings: ScannerSettingsWriteSchema.partial().optional(),
});
/** `detachEvent` lets the change go through while the scanner sits on an event of the old mode. */
export const ScannerModeSchema = z.object({
  mode: ModeSchema,
  detachEvent: z.boolean().optional(),
});
/** A new scanner, plus its first pairing code when it is a browser device. */
export const CreatedScannerSchema = ScannerSchema.extend({
  pairing: z.object({ code: z.string(), url: z.string(), expiresAt: TimestampSchema }).nullable(),
});
export const ScannerSamplePassSchema = z.object({ passId: IdSchema, templateId: IdSchema });
export const ScannerListQuerySchema = PageQuerySchema.extend({
  orgId: IdSchema.optional(),
  status: z.enum(['not_paired', 'paired', 'revoked']).optional(),
  eventId: IdSchema.optional(),
  q: z.string().trim().max(80).optional(),
});
export const ScannerListSchema = pageOf(ScannerSchema);
/** `replaces`: a paired device of the same org and mode that this pairing replaces; the server revokes it (`removed`) when the code is redeemed. */
export const ScannerPairingRequestSchema = z.object({
  replaces: IdSchema.optional().describe('The device this one replaces.'),
});
export const ScannerPairingSchema = z.object({
  code: z.string().nullable().describe('Null only on an Idempotency-Key replay.'),
  url: z.string().nullable().describe('Null only on an Idempotency-Key replay.'),
  expiresAt: TimestampSchema,
  keyedTags: KeyedTagsSchema.optional().describe('Replacing code only: tags the old device keyed.'),
});
export const ScannerPairingStateSchema = z.object({
  state: z.enum(['waiting', 'paired', 'expired']),
  device: z.object({ label: z.string(), at: TimestampSchema }).nullable(),
});
export const TerminalTokenSchema = z.object({
  token: z.string().nullable().describe('Null only on an Idempotency-Key replay.'),
  expiresAt: TimestampSchema,
});
export const ScannerStatsSchema = z.object({
  days: z.array(
    z.object({
      day: z.string(),
      ok: z.number().int(),
      headsUp: z.number().int(),
      refused: z.number().int(),
    }),
  ),
  methods: z.record(ScanMethodSchema, z.number().int()),
  lastSeenAt: TimestampSchema.nullable(),
});
const EventMatchSchema = z.object({
  input: z.string().min(1).max(64),
  values: z.array(z.string().min(1).max(120)).min(1).max(20),
});
export const ScanEventSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  mode: ModeSchema,
  name: z.string(),
  templateIds: z.array(IdSchema),
  match: EventMatchSchema.nullable(),
  opensAt: TimestampSchema,
  closesAt: TimestampSchema,
  timeZone: z.string(),
  capacity: z.number().int().nullable(),
  reentry: z.boolean(),
  /** Full is final for every role. Needs a capacity. */
  hardLimit: z.boolean().optional(),
  /** The staff note. No other display field lives on an event (SA D21). */
  note: PlainLineSchema(140).nullable(),
  /** The codes this event's doors accept (`accepted-codes.ts`); null or absent inherits. */
  acceptedCodes: AcceptedCodesSchema.nullable().optional(),
  status: z.enum(['upcoming', 'live', 'ended', 'archived']),
  arrived: z.number().int(),
  expected: z.number().int(),
  scanners: z.number().int(),
});
export type ScanEventDto = z.infer<typeof ScanEventSchema>;
const eventFields = {
  name: PlainLineSchema(80),
  templateIds: z.array(IdSchema).min(1).max(20),
  match: EventMatchSchema.nullable().optional(),
  opensAt: TimestampSchema,
  closesAt: TimestampSchema,
  timeZone: TimeZoneSchema,
  capacity: z.number().int().min(1).nullable().optional(),
  reentry: z.boolean().optional(),
  hardLimit: z.boolean().optional(),
  note: PlainLineSchema(140).nullable().optional(),
  /** The codes this event's doors accept; null clears to inherit. */
  acceptedCodes: AcceptedCodesSchema.nullable().optional(),
};
const closesAfterOpens = (v: { opensAt?: number; closesAt?: number }) =>
  v.opensAt === undefined || v.closesAt === undefined || v.closesAt > v.opensAt;
export const CreateScanEventSchema = z
  .object({ orgId: IdSchema, ...eventFields })
  .refine(closesAfterOpens, { path: ['closesAt'], message: 'Closing must be after opening.' });
export const UpdateScanEventSchema = z
  .object(eventFields)
  .partial()
  .extend({ archived: z.boolean().optional() })
  .refine(closesAfterOpens, { path: ['closesAt'], message: 'Closing must be after opening.' });
export const ScanEventAssignSchema = z.object({ scannerIds: z.array(IdSchema).max(200) });
export const ScanEventListQuerySchema = PageQuerySchema.extend({
  orgId: IdSchema.optional(),
  status: z.enum(['upcoming', 'live', 'ended', 'archived']).optional(),
  q: z.string().trim().max(80).optional(),
});
export { type ScanRecordDto, ScanRecordSchema } from './scanners-records.ts';
export const ScanEventLiveSchema = z.object({
  arrived: z.number().int(),
  inside: z.number().int().nullable(),
  expected: z.number().int(),
  capacity: z.number().int().nullable(),
  perMinute: z
    .array(
      z.object({
        at: TimestampSchema,
        ok: z.number().int(),
        headsUp: z.number().int(),
        refused: z.number().int(),
      }),
    )
    .max(30),
  scanners: z.array(
    z.object({
      id: IdSchema,
      name: z.string(),
      ok: z.number().int(),
      lastScanAt: TimestampSchema.nullable(),
      online: z.boolean(),
    }),
  ),
  reasons: z.array(z.object({ reason: ScanReasonSchema, count: z.number().int() })),
  latest: z.array(ScanRecordSchema).max(20),
});
export const ScanStaffSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  name: z.string(),
  role: ScanRoleSchema,
  pinSetAt: TimestampSchema,
  pinResetRequired: z.boolean(),
  /** Named sign-in is locked for the day (50 wrong PINs); an admin can unlock. */
  pinLockedToday: z.boolean(),
  locked: z.boolean(),
  disabledAt: TimestampSchema.nullable(),
  today: z.number().int(),
  lastScan: z.object({ at: TimestampSchema, scannerName: z.string() }).nullable(),
  badges: z.number().int().optional(),
  badgePinSet: z.boolean().optional(),
  badgeState: BadgeStateSchema.optional(),
  /** The PassBook user this person is linked to; null when none. Never the email. */
  link: z.object({ userId: IdSchema, name: z.string().nullable() }).nullable().optional(),
  /** Overrides this person granted in the last hour, counted against `scan.overrideBudgetPerHour`. */
  overridesThisHour: z.number().int().nonnegative().optional(),
  /** May use Identify on any staff device. Absent reads as false. */
  identify: z.boolean().optional(),
  /** The camera this person starts with; null or absent follows the device. */
  cameraDefault: ScanCameraSettingSchema.nullable().optional(),
  /** A practice person: Test only, listed to the learner who made them. */
  practice: z.boolean().optional(),
});
/** Links a staff row to the PassBook user who has this email. */
export const LinkScanStaffSchema = z.object({ email: z.string().trim().min(3).max(254) });
export const CreateScanStaffSchema = z.object({
  orgId: IdSchema,
  name: PlainLineSchema(40),
  role: ScanRoleSchema,
  identify: z.boolean().optional(),
  cameraDefault: ScanCameraSettingSchema.nullable().optional(),
  /** Makes a practice person: Test only, one per learner, never counted against seats. */
  practice: z.boolean().optional(),
});
export const UpdateScanStaffSchema = z.object({
  name: PlainLineSchema(40).optional(),
  role: ScanRoleSchema.optional(),
  disabled: z.boolean().optional(),
  identify: z.boolean().optional(),
  cameraDefault: ScanCameraSettingSchema.nullable().optional(),
});
/** Shown once, when a person is added or a PIN is reset. */
export const StaffPinSchema = z.object({
  pin: z.nullable(z.string().regex(/^\d{6}$/)).describe('Null only on an Idempotency-Key replay.'),
});
export const ScanListQuerySchema = PageQuerySchema.extend({
  q: z.string().trim().max(80).optional(),
  orgId: IdSchema.optional(),
  scannerId: IdSchema.optional(),
  staffId: IdSchema.optional(),
  eventId: IdSchema.optional(),
  /** A pass type: the scans of one template. */
  templateId: IdSchema.optional(),
  passId: IdSchema.optional(),
  outcome: z.enum(['ok', 'heads_up', 'refused', 'undone']).optional(),
  reason: ScanReasonSchema.optional(),
  from: z.coerce.number().int().nonnegative().optional(),
  to: z.coerce.number().int().nonnegative().optional(),
  createdAfter: z.coerce.number().int().nonnegative().optional(),
  createdBefore: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** `identify` lists identify rows, `all` both; `scan` keeps older clients on scans only. */
  kind: z.enum(['scan', 'identify', 'all']).default('scan'),
});
export const ScanRecordListSchema = pageOf(ScanRecordSchema);
/** For API keys with `scans:read`: no pass titles, no staff names. */
export const ScanFeedRowSchema = z.object({
  id: IdSchema,
  at: TimestampSchema,
  passId: IdSchema.nullable(),
  externalId: z.string().nullable(),
  templateId: IdSchema.nullable(),
  eventId: IdSchema.nullable(),
  actionId: z.string().nullable(),
  kind: ScanRecordKindSchema.nullable(),
  outcome: ScanRecordOutcomeSchema,
  reason: ScanReasonSchema.nullable(),
  amount: z.number().nullable(),
  before: z.any().nullable(),
  after: z.any().nullable(),
  method: ScanRecordMethodSchema,
  scannerId: IdSchema.nullable(),
  scannerName: z.string().nullable(),
  undoneAt: TimestampSchema.nullable(),
});
export const ScanFeedSchema = pageOf(ScanFeedRowSchema);
