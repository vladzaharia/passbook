import { z } from 'zod';
import { acceptsArrangementKey } from '../scan-arrangements.ts';
import { LiveCodeOutcomeSchema, PresentedCodeSchema } from './accepted-codes.ts';
import { ScanCredentialSchema } from './assurance.ts';
import { ChannelSchema } from './channels.ts';
import { CheckInPolicySchema, CheckInStateSchema, SetupDirectionSchema } from './check-in.ts';
import { IdSchema, JsonSchema, ModeSchema, TimestampSchema } from './common.ts';
import { ScannerTagsSettingsSchema, ScannerTagsWriteSchema, ScanTagSchema } from './nfc-tags.ts';
import { matchesReceiptOffer, ReceiptLocatorSchema } from './profile-receipt.ts';
import { ScanAccessSchema } from './scan-access.ts';
import { ScanActionInputSchema } from './scan-action-input.ts';
import { ScanAdmitSchema } from './scan-admit.ts';
import {
  ScanAdminScopeSchema,
  ScanCameraSettingSchema,
  ScanIdentifySettingSchema,
  ScanUndoApprovalSchema,
  UuidV7Schema,
} from './scan-base.ts';
import { ScanCountsSchema } from './scan-counts.ts';
import { ScanCustomerViewReadSchema } from './scan-customer.ts';
import {
  CustomerDisplaySettingsReadSchema,
  CustomerDisplaySettingsSchema,
} from './scan-customer-display.ts';
import { ScanDisplayReadSchema } from './scan-display.ts';
import { ArrangementKeyReadSchema } from './scan-displays.ts';
import { ScanOccupancySchema } from './scan-occupancy.ts';
import { ScanReasonSchema } from './scan-reasons.ts';
import { ScanValueSchema } from './scan-value.ts';
import { refineChooseOutcome, ScanChooseSchema, ScanTicketChoicesSchema } from './tag-records.ts';

export { type ScanAccess, ScanAccessSchema } from './scan-access.ts';
export { type ScanActionInput, ScanActionInputSchema } from './scan-action-input.ts';
export {
  ScanAdminScopeSchema,
  ScanApprovalSchema,
  ScanDirectionSchema,
  ScanPinSchema,
  TimeZoneSchema,
  UuidV7Schema,
} from './scan-base.ts';
export { type ScanTarget, ScanTargetSchema } from './scan-target.ts';

import { ScanBundleSchema, ScanGroupMemberSchema } from './scan-group.ts';

export { ScanCountsSchema } from './scan-counts.ts';
export { type ScanOccupancy, ScanOccupancySchema } from './scan-occupancy.ts';
export {
  SCAN_HEADS_UP_REASONS,
  SCAN_REFUSED_REASONS,
  type ScanReason,
  ScanReasonSchema,
} from './scan-reasons.ts';
export { ScanValueSchema } from './scan-value.ts';
export const ScanMethodSchema = z.enum(['camera', 'wedge', 'nfc', 'manual']);
export type ScanMethod = z.infer<typeof ScanMethodSchema>;
/** What a record shows: the system's auto tap-out has a method of its own; no client sends it. */
export const ScanRecordMethodSchema = z.enum([...ScanMethodSchema.options, 'auto']);
export const ScanActionKindSchema = z.enum(['check_in', 'add', 'take', 'set', 'use_up']);
export const ScanRoleSchema = z.enum(['door', 'desk', 'manager']);
export type ScanRole = z.infer<typeof ScanRoleSchema>;
export const CodeFormatSchema = z.enum([
  'qr',
  'pdf417',
  'aztec',
  'code128',
  'code39',
  'codabar',
  'ean13',
  'itf',
]);
export const ScanOutcomeKindSchema = z.enum(['ok', 'heads_up', 'refused', 'ready']);
export type ScanOutcomeKind = z.infer<typeof ScanOutcomeKindSchema>;
/** What `scans.outcome` can hold: a stored scan is never `ready`. */
export const ScanRecordOutcomeSchema = z.enum(['ok', 'heads_up', 'refused']);
/** What `scans.action_kind` can hold: the action kinds, and `undo` for the row an undo writes. */
export const ScanRecordKindSchema = z.enum([...ScanActionKindSchema.options, 'undo']);
export const ScannerSettingsSchema = z.object({
  checkIn: CheckInPolicySchema.optional(),
  direction: SetupDirectionSchema.optional(),
  showPhoto: z.boolean().optional(),
  acceptAllTemplates: z.boolean().optional(),
  flow: z.enum(['auto', 'choose']),
  defaultActionId: z.string().min(1).max(32).nullable(),
  roleWithoutSignIn: z.enum(['door', 'desk']),
  staffSignIn: z.boolean(),
  letInAgain: z.enum(['anyone', 'manager', 'never']),
  /** The built-in reader: a hand-held's barcode engine or the device's own NFC. External NFC readers are `nfcReader` (`nfc-reader.ts`). */
  reader: z.enum(['none', 'barcode', 'nfc']),
  lookup: z.boolean(),
  offline: z.boolean(),
  whenOffline: z.enum(['stop', 'decide', 'list']).optional(),
  dailyAmount: z.number().int().min(1).max(10_000_000).nullable(),
  /** A full place refuses every role: `capacity_full` is never overridable at this door. */
  hardLimit: z.boolean().optional(),
  /** Whose PIN approves a risky action. Managers when absent; `set` and hard refusals never relax. */
  approvals: z.enum(['managers', 'desk']).optional(),
  /** Who may assign tags here. Absent: desk for a pass, manager for a person. */
  tags: ScannerTagsSettingsSchema.optional(),
  /** Absent: the role's theme (`appearanceOf`). */
  appearance: z.enum(['system', 'light', 'dark']).optional(),
  /** `public` shows no names, reasons or refusals; absent is `public` (`audienceOf`). */
  monitorAudience: z.enum(['public', 'staff']).optional(),
  /** A Screen's cues (customer display, kiosk). Absent is off. */
  sound: z.boolean().optional(),
  /** Screens. `arrangement` is the setup default preset; absent is `auto`. Reads keep a newer server's key; writes use `ScannerSettingsWriteSchema`. */
  display: z
    .object({
      arrangement: ArrangementKeyReadSchema.optional(),
      /** What a customer screen shows (Marquee). Read tolerantly; writes use `CustomerDisplaySettingsSchema`. */
      customer: CustomerDisplaySettingsReadSchema.optional(),
    })
    .optional(),
  /** Identify mode on this device. Absent is `off` (`identifyOf`). */
  identify: ScanIdentifySettingSchema.optional(),
  /** Whether the camera starts on. Absent is `on` (`cameraOf`); a staff `cameraDefault` and the person's own last choice on the device come first. */
  camera: ScanCameraSettingSchema.optional(),
  /** The frame around a scan result. `null` or absent follows the org's `scan.resultFrame` (`resultFrameOf`). */
  resultFrame: z.boolean().nullable().optional(),
});
export type ScannerSettings = z.infer<typeof ScannerSettingsSchema>;
/** What a setup or scanner write accepts: the preset key must be in the registry. */
export const ScannerSettingsWriteSchema = ScannerSettingsSchema.extend({
  tags: ScannerTagsWriteSchema.optional(),
  display: z
    .object({
      arrangement: ArrangementKeyReadSchema.refine(
        (key): boolean => acceptsArrangementKey(key),
        'Unknown arrangement',
      ).optional(),
      customer: CustomerDisplaySettingsSchema.optional(),
    })
    .optional(),
});

/** An admin names the org in `scope`, as on any scan call. A scanner never sends it. */
export const ScanUndoRequestSchema = z.strictObject({
  idempotencyKey: UuidV7Schema,
  scope: ScanAdminScopeSchema.optional(),
  /** Undo of another device's scan: the Manager's PIN, required under `scan.approvalPin: 'always'`. */
  approval: ScanUndoApprovalSchema.optional(),
});

export const ScanPreviousSchema = z.object({
  scanId: IdSchema,
  at: TimestampSchema,
  scannerName: z.string(),
  staffName: z.string().nullable(),
  actionLabel: z.string(),
  override: z.boolean(),
});
export const ScanCardActionSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: ScanActionKindSchema,
  available: z.boolean(),
  /** Why it is locked; `approval` means a Manager PIN unlocks it. */
  lock: z.enum(['role', 'approval', 'max']).nullable(),
  reason: ScanReasonSchema.nullable(),
  amount: z
    .union([
      z.object({ fixed: z.number() }),
      z.object({
        max: z.number(),
        presets: z.array(z.number()),
        default: z.number().nullable(),
      }),
    ])
    .nullable(),
  confirm: z.boolean(),
  confirmAbove: z.number().nullable(),
  cooldownRemainingMs: z.number().int().nullable(),
  armable: z.enum(['sticky', 'once']).nullable(),
  rewardLabel: z.string().nullable(),
  /** A `set` with no fixed value: what it accepts. */
  input: ScanActionInputSchema.optional(),
});
export const ScanTemplateRefSchema = z.object({ name: z.string(), style: z.string() });
export const ScanCardSchema = z.object({
  checkIn: CheckInStateSchema.optional(),
  passId: IdSchema,
  version: z.number().int(),
  mode: ModeSchema,
  title: z.string(),
  subtitle: z.string().nullable(),
  template: z.object({ id: IdSchema, name: z.string(), style: z.string() }),
  status: z.enum(['active', 'voided', 'expired', 'removed']),
  validFrom: TimestampSchema.nullable(),
  validUntil: TimestampSchema.nullable(),
  flags: z
    .array(z.object({ label: z.string(), tone: z.enum(['warning', 'neutral']), stop: z.boolean() }))
    .max(4),
  /** System data from action inputs: pickers, headline subs, the desk draft preview. Not a display. */
  values: z.array(ScanValueSchema).max(3),
  actions: z.array(ScanCardActionSchema).max(6),
  /** Screen `ready`, for the desk panel. A result card never paints this one (DM 1.11 rule 13). */
  display: ScanDisplayReadSchema,
  lastScans: z
    .array(
      z.object({
        scanId: IdSchema,
        at: TimestampSchema,
        actionLabel: z.string(),
        outcome: ScanOutcomeKindSchema,
        scannerName: z.string(),
        undoable: z.boolean(),
      }),
    )
    .max(3),
  bundle: ScanBundleSchema.nullable(),
  door: z.object({ state: z.enum(['in', 'out']).nullable() }).nullable(),
  access: ScanAccessSchema.nullable().default(null),
  /** The tag this was read from. Desk and up only; never on a customer screen. */
  tag: ScanTagSchema.nullable().optional(),
  /** Where the pass is now, for a scanner with a place. Null on every other card. */
  occupancy: ScanOccupancySchema.nullable().optional(),
  /** The pass JSON minus barcode, barcodes, nfc, authenticationToken, webServiceURL and serialNumber. */
  passView: z.object({
    passJson: JsonSchema,
    assetBaseUrl: z.string(),
    assetGrant: z.string(),
    assetNames: z.array(z.string()),
  }),
});
export const ScanMilestoneSchema = z.enum(['count', 'all_in', 'reward']);
export const ScanOutcomeBaseSchema = z.object({
  /** A voluntary Test receipt prompt, on the winning online check-in response only. */
  receiptOffer: z.literal(true).optional(),
  receiptLocator: ReceiptLocatorSchema.optional(),
  /** A named Test operator can privately review the accepted details of this new arrival. */
  optionalView: z.literal(true).optional(),
  /** One preselected group for this Test staff device, on the private resolve response only. */
  partyReady: z.literal(true).optional(),
  checkIn: CheckInStateSchema.optional(),
  scanId: IdSchema.nullable(),
  kind: ScanOutcomeKindSchema,
  reason: ScanReasonSchema.nullable(),
  replay: z.boolean(),
  action: z.object({ id: z.string(), label: z.string(), kind: ScanActionKindSchema }).nullable(),
  card: ScanCardSchema.nullable(),
  previous: ScanPreviousSchema.nullable(),
  /** The scanner's event, on `wrong_event`, `not_yet_valid`, `ended` and `capacity_full`. */
  event: z.object({ name: z.string(), startsAt: TimestampSchema }).nullable().optional(),
  /** What the server verified for a credential presentation; staff screens only, never a Customer screen. */
  credential: ScanCredentialSchema.nullable().optional(),
  /** What was read (`accepted-codes.ts`), on every outcome with a read. */
  code: PresentedCodeSchema.optional(),
  /** Only when the pass has LiveCode; scanners read this, not `credential`. */
  liveCode: LiveCodeOutcomeSchema.optional(),
  /** Set whenever a pass was found; on test_pass and live_pass it is the only identity. */
  template: ScanTemplateRefSchema.nullable(),
  at: TimestampSchema.nullable(),
  cooldownRemainingMs: z.number().int().nullable(),
  value: ScanValueSchema.nullable(),
  flags: z.array(z.string()),
  /** The channel a `channel_off` refusal names. */
  channel: ChannelSchema.nullable().optional(),
  overridable: z.boolean(), // A Manager PIN can unlock this heads-up.
  /** The refusal is one an override can lift (a gate), not an entry rule. Absent from older servers. */
  refusalOverridable: z.boolean().optional(),
  exitAllowed: z.boolean().optional(), // OC4: a voided or ended pass that is inside can only check out
  /** The org has active managers. */
  approvals: z.boolean(),
  /** On `needs_approval`: the request's hash, which a help raise and `GET /scan/approvers` take. */
  requestHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable()
    .optional(),
  group: z
    .object({
      total: z.number().int(),
      done: z.number().int(),
      already: z.number().int(),
      refused: z.number().int(),
      members: z.array(ScanGroupMemberSchema).max(10).optional(),
    })
    .nullable(),
  /** The bundle behind the scanned pass: the "Check in all" chip. Also on `card` for a ready card. */
  bundle: ScanBundleSchema.nullable().optional(),
  inBundle: z.boolean().optional(), // act answers: the pass is in a bundle (the members come from resolve)
  counts: ScanCountsSchema,
  milestone: ScanMilestoneSchema.nullable(),
  undoUntil: TimestampSchema.nullable(),
  access: ScanAccessSchema.nullable().default(null),
  admit: ScanAdmitSchema.nullable().optional(),
  tag: ScanTagSchema.nullable().optional(),
  /** Two or more of the tag's passes would admit: pick one (`ScanChooseFollow`). */
  choose: ScanChooseSchema.nullable().optional(),
  tickets: ScanTicketChoicesSchema,
  occupancy: ScanOccupancySchema.nullable().optional(),
  /** The outcome's screen. Null for system screens and unknown passes, so refusals stay byte-equal across orgs. */
  display: ScanDisplayReadSchema.nullable(),
  /** The customer screen's body, for a device that reports `native.customerDisplay.active` (the Duo outer screen). */
  customer: ScanCustomerViewReadSchema.optional().catch(undefined).meta({
    type: 'object',
    description: 'Same fields as the customer view. Unreadable is absent.',
  }),
});
/** A `choose` outcome is pinned to a non-overridable `heads_up`, so an older client cannot show it as `ok`. */
export const ScanOutcomeSchema = ScanOutcomeBaseSchema.superRefine(refineChooseOutcome)
  .refine(matchesReceiptOffer, {
    path: ['receiptLocator'],
    message: 'Expected a matching receipt offer.',
  })
  .refine(
    (outcome) =>
      (!outcome.receiptOffer && !outcome.optionalView) ||
      (outcome.kind === 'ok' &&
        !outcome.replay &&
        !!outcome.scanId &&
        outcome.action?.kind === 'check_in' &&
        outcome.checkIn?.direction !== 'out' &&
        outcome.occupancy?.direction !== 'out' &&
        !outcome.group &&
        !outcome.value),
    { path: ['receiptOffer'], message: 'Only a new arrival can offer an optional action.' },
  )
  .refine(
    (o) =>
      !o.partyReady || (o.kind === 'ready' && !o.replay && !o.choose && o.card?.mode === 'test'),
    { path: ['partyReady'], message: 'A party needs a fresh, resolved Test membership.' },
  );
export type ScanOutcome = z.infer<typeof ScanOutcomeSchema>;
export type ScanCard = z.infer<typeof ScanCardSchema>;
export type ScanCounts = z.infer<typeof ScanCountsSchema>;
