import { z } from 'zod';
import { AssuranceLevelSchema, OverrideBudgetSchema, OverrideFactorSchema } from './assurance.ts';
import { IdSchema, ModeSchema, TimestampSchema } from './common.ts';
import { ScanPinSchema, ScanRoleSchema, ScanUndoRequestSchema } from './scan.ts';
import { ScanActRequestBaseSchema } from './scan-act.ts';
import {
  BADGE_ONBOARDING_ERROR_CODES,
  BadgeOnboardingSchema,
  MyBadgeOnboardingSchema,
  SetupCodeInputSchema,
  SetupCodeIssueSchema,
} from './scan-badge-onboarding.ts';
import { BadgePinSchema, BadgeReadSchema } from './scan-badge-step-up.ts';
import {
  actOriginNamesPass,
  ScanOverrideApprovalSchema,
  TimeZoneSchema,
  UuidV7Schema,
} from './scan-base.ts';

export {
  type AssuranceLevel,
  AssuranceLevelSchema,
  type ScanCredential,
  ScanCredentialSchema,
} from './assurance.ts';
export * from './scan-badge-onboarding.ts';
export * from './scan-badge-step-up.ts';

export const BADGE_LIMITS = {
  /** `BADGE_PIN_REQUIRED` challenge: single use. */
  challengeMs: 60_000,
  /** Override challenge, from the summary to the Manager's read. */
  overrideChallengeMs: 120_000,
  /** Override grant: single use, bound to the request hash and device. */
  grantMs: 60_000,
  /** A step-up lapses after this long with no user action (`staff_step_seen_at`). */
  stepUpIdleMs: 15 * 60_000,
  /** Badge reads per device per 10 minutes. */
  readsPerDevice: 30,
  readsWindowMs: 10 * 60_000,
  /** Personal PIN misses: per person per device per 5 min, and per person per hour. */
  pinMissesPerDevice: 5,
  pinMissesPerHour: 20,
  /** Approvals per approver per hour (D16 cap). */
  approvalsPerHour: 60,
  /** Kiosk approvals per staff member and per device per hour. */
  kioskApprovalsPerStaffHour: 10,
  kioskApprovalsPerDeviceHour: 20,
  /** Active links per staff member. */
  linksPerStaff: 3,
} as const;

/** What the Manager is asked to approve, rendered by the server from facts it re-derived. */
export const OverrideSummarySchema = z.strictObject({
  action: z.string(),
  amount: z.number().nullable(),
  max: z.number().nullable(),
  reason: z.string().nullable(),
  /** First name and last initial. */
  holder: z.string().nullable(),
  device: z.string(),
  profileActionId: z
    .string()
    .min(1)
    .max(32)
    .refine((value) => value !== 'auto')
    .optional(),
});
/**
 * `POST /scan/approvals/override`: the act or the undo to approve. The `approval` arm is omitted,
 * so no Manager PIN rides in and the request hash is unambiguous at redeem. Override and PIN
 * routes answer `Cache-Control: no-store`.
 */
export const OverrideStartSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('act'),
    request: ScanActRequestBaseSchema.omit({ approval: true }).refine(actOriginNamesPass),
  }),
  z.strictObject({
    kind: z.literal('profile'),
    request: z.strictObject({ attemptId: IdSchema, idempotencyKey: UuidV7Schema }),
  }),
  z.strictObject({
    kind: z.literal('undo'),
    scanId: IdSchema,
    request: ScanUndoRequestSchema.omit({ approval: true }),
  }),
]);
/** `POST /me/approvals/{id}/not-me`: a Manager disowns a receipt: the badge link ends, the PIN clears and the admins are told. */
export const ApprovalNotMeSchema = z.strictObject({ note: z.string().max(500).optional() });
export const OverrideChallengeSchema = z.strictObject({
  challenge: IdSchema,
  summary: OverrideSummarySchema,
  expiresAt: TimestampSchema,
});
/** `POST /scan/approvals/override/{challenge}`: the read, then (after a 401) the PIN challenge with the PIN. */
export const OverrideConfirmSchema = z.union([
  z.strictObject({ read: BadgeReadSchema }),
  BadgePinSchema,
]);
export const OverrideGrantSchema = z.strictObject({
  overrideId: IdSchema,
  expiresAt: TimestampSchema,
});
/** The `approval` arm of an act or undo that redeems a grant (joins the approval unions after #562). */
export const OverrideApprovalSchema = ScanOverrideApprovalSchema;

/** Audit actions and log codes of the kiosk approval grant. */
export const KIOSK_APPROVAL_AUDIT_ACTIONS = ['scan.kiosk.approval_refused'] as const;
export const KIOSK_APPROVAL_LOG_CODES = ['KIOSK_APPROVAL_CAPPED', 'KIOSK_APPROVAL_STALE'] as const;

export const BADGE_ERROR_CODES = [
  'BADGE_PIN_REQUIRED',
  'BADGE_NOT_ACCEPTED',
  'BADGE_CODE_USED',
  'BADGE_INACTIVE',
  'BADGE_CHALLENGE_INVALID',
  'BADGE_PASS_AMBIGUOUS',
  'BADGE_ROLLING_PROBE',
  'LEVEL_TOO_LOW',
  'OVERRIDE_FACTOR',
  'OVERRIDE_LIMIT',
  'APPROVAL_LEVEL',
  'APPROVAL_GRANT_INVALID',
  'STEP_UP_REQUIRED',
  'PIN_INVALID',
  'PIN_LOCKED',
  'PIN_WEAK',
  'STAFF_NOT_BOUND',
  ...BADGE_ONBOARDING_ERROR_CODES,
] as const;
export const BadgeErrorCodeSchema = z.enum(BADGE_ERROR_CODES);
/** The rolling step was already read (a door scan, or an earlier use): wait for the next code. */
export const BadgeCodeUsedSchema = z.strictObject({
  code: z.literal('BADGE_CODE_USED'),
  retryAfterMs: z.number().int().nonnegative().optional(),
});
/** 403 on a networked decision below the minimum; a step-up can raise it. */
export const ApprovalLevelErrorSchema = z.strictObject({
  code: z.literal('APPROVAL_LEVEL'),
  required: AssuranceLevelSchema,
  have: AssuranceLevelSchema,
  stepUp: z.boolean(),
});
/** 429 after too many PIN misses. */
export const BadgeLockoutSchema = z.strictObject({
  code: z.literal('PIN_LOCKED'),
  retryAfterSec: z.number().int().positive(),
});

/** A link between a pass and a staff member (`scan_staff_badges`). */
export const BADGE_END_CAUSES = [
  'unlinked',
  'holder_changed',
  'staff_removed',
  'pass_removed',
] as const;
/** An active tag binding on a badge's pass or on its owner: it counts as part of the badge. */
export const StaffBadgeTagSchema = z.strictObject({
  id: IdSchema,
  tier: z.enum(['secure', 'basic']),
  boundAt: TimestampSchema,
  boundBy: z.strictObject({ kind: z.enum(['user', 'staff', 'scanner']), id: z.string() }),
});
export const StaffBadgeSchema = z.strictObject({
  id: IdSchema,
  staffId: IdSchema,
  passId: IdSchema,
  templateName: z.string().nullable(),
  mode: ModeSchema,
  createdByUserId: IdSchema.nullable(),
  createdAt: TimestampSchema,
  endedAt: TimestampSchema.nullable(),
  endCause: z.enum(BADGE_END_CAUSES).nullable(),
  /** The pass's credential: `rolling` when it has a rolling code. */
  factor: z.enum(['rolling', 'static']).optional(),
  tags: z.array(StaffBadgeTagSchema).max(50).optional(),
  onboarding: BadgeOnboardingSchema.optional(),
});
/** The link response: the setup code is returned here once and in no read. */
export const LinkStaffBadgeResponseSchema = StaffBadgeSchema.extend(SetupCodeIssueSchema.shape);
export const StaffBadgeListSchema = z.strictObject({ items: z.array(StaffBadgeSchema).max(50) });
/** The tag binding ids the admin was shown; the link needs them to equal the active set exactly. */
const AcceptedTagsSchema = z.array(IdSchema).max(50).optional();
/** `POST /scan-staff/{id}/badges`: a pass, or the template and member number that name one. */
export const CreateStaffBadgeSchema = z.union([
  z.strictObject({ passId: IdSchema, acceptedTags: AcceptedTagsSchema }),
  z.strictObject({
    templateId: IdSchema,
    memberId: z.string().trim().min(1).max(120),
    acceptedTags: AcceptedTagsSchema,
  }),
]);
/** `GET /scan-staff/{id}/badges/preview`: `passId`, or `templateId` and `memberId`. */
export const StaffBadgePreviewQuerySchema = z.object({
  passId: IdSchema.optional(),
  templateId: IdSchema.optional(),
  memberId: z.string().trim().min(1).max(120).optional(),
});
/** The pass a link would use and the tag bindings it would accept. */
export const StaffBadgePreviewSchema = z.strictObject({
  passId: IdSchema,
  tags: z.array(StaffBadgeTagSchema).max(50),
  /** `j•••@g•••.com` from `maskEmail`, or null when the pass has no holder email. A full address cannot match. */
  holderEmailMasked: z
    .string()
    .max(80)
    .regex(/^[^@•]?•••@[^@•]?•••(\.[A-Za-z0-9-]+)?$/)
    .nullable()
    .optional(),
  holderMismatch: z.boolean().optional(),
});
/** With `{badgeId}` the reset also issues a fresh code for that link, once. */
export const ResetBadgePinResponseSchema = z.strictObject({
  badgePinSet: z.literal(false),
  setup: SetupCodeIssueSchema.optional(),
});

/** One digit repeated, or a straight run up or down. The server also refuses the staff PIN. */
export const isWeakBadgePin = (pin: string): boolean => {
  const d = [...pin].map(Number);
  const step = (d[1] ?? 0) - (d[0] ?? 0);
  return Math.abs(step) <= 1 && d.every((n, i) => i === 0 || n - (d[i - 1] ?? 0) === step);
};
const NewBadgePinSchema = ScanPinSchema.refine(
  (p) => !isWeakBadgePin(p),
  'Pick a PIN that is not a run or a repeat.',
);
/**
 * `PUT /me/badges/{staffId}/pin`. First set: the setup code. Change: the current personal PIN.
 * The staff PIN is no proof for either, and the client states no level, factor or mode.
 */
export const SetBadgePinSchema = z.union([
  z.strictObject({ badgeId: IdSchema, setupCode: SetupCodeInputSchema, pin: NewBadgePinSchema }),
  z.strictObject({ current: ScanPinSchema, pin: NewBadgePinSchema }),
]);
/** `GET /me/badges`. */
export const MyBadgeSchema = z.strictObject({
  /** The link's id: the setup route's `?badge=` and the first-set arm. */
  badgeId: IdSchema,
  staffId: IdSchema,
  orgName: z.string(),
  role: ScanRoleSchema,
  passId: IdSchema,
  pinSet: z.boolean(),
  active: z.boolean(),
  mode: ModeSchema.optional(),
  onboarding: MyBadgeOnboardingSchema.optional(),
  /** The org's zone, for the times the setup page shows. */
  timeZone: TimeZoneSchema.optional(),
});
export const MyBadgesSchema = z.strictObject({ items: z.array(MyBadgeSchema).max(50) });
/** `GET /me/approvals`: what Managers' own badges approved. "Not me" ends the badge link, clears the PIN and tells the admins. */
export const ApprovalReceiptSchema = z.strictObject({
  id: IdSchema,
  summary: z.string(),
  device: z.string(),
  at: TimestampSchema,
});
export const ApprovalReceiptsSchema = z.strictObject({
  items: z.array(ApprovalReceiptSchema).max(100),
});
/** `GET /scan/approvals/receipts`: the bound staff member's own approvals, last 24 h, on their devices. */
export const ScanApprovalReceiptSchema = z.strictObject({
  id: IdSchema,
  at: TimestampSchema,
  /** The pass's label only; the holder appears in `summary`, masked. */
  passLabel: z.string().nullable(),
  deviceName: z.string(),
  /** What was approved, as the help detail shows it. */
  summary: OverrideSummarySchema,
  /** `granted` until the requester spends it, then `used`; `expired` when the grant lapsed unused. */
  outcome: z.enum(['granted', 'used', 'expired']),
  level: AssuranceLevelSchema,
});
export const ScanApprovalReceiptsSchema = z.strictObject({
  items: z.array(ScanApprovalReceiptSchema).max(100),
});
/** `POST /scan/approvals/{id}/not-me`: the personal PIN; ends the badge link, clears the PIN and tells the admins, as the portal's Not me does. */
export const ScanDeviceNotMeSchema = z.strictObject({ pin: ScanPinSchema });
/** The org's badge policy, as the session and the settings page show it. */
export const BadgePolicySchema = z.strictObject({
  enabled: z.boolean(),
  levels: z.strictObject({
    signIn: AssuranceLevelSchema,
    approve: AssuranceLevelSchema,
    /** Retired with `scan.levels.access`: still sent as `low` for one deploy so an older Console parses. */
    access: z.literal('low').optional(),
  }),
  overrideFactor: OverrideFactorSchema,
  overrideBudgetPerHour: OverrideBudgetSchema,
});
export type BadgePolicy = z.infer<typeof BadgePolicySchema>;
