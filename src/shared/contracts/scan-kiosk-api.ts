import { z } from 'zod';
import { ROSTER_MAX_ENTRIES } from '../scan-offline.ts';
import { RosterRefuseSchema } from './accepted-codes.ts';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { CustomerReviewCommandSchema, CustomerReviewResultSchema } from './profile-customer.ts';
import { UuidV7Schema } from './scan.ts';
import { BadgePinSchema, BadgeSignInSchema } from './scan-badge-step-up.ts';
import {
  CardOnlyDisplaySchema,
  CardOnlyInputSchema,
  CardOnlyNoticeSchema,
  CardOnlyOutcomeResultSchema,
  CardOnlyOutcomeSchema,
  CardOnlyResultSchema,
  CardOnlySaveSchema,
  CardOnlyViewSchema,
} from './scan-card-only.ts';
import {
  PresentationIntentRequestSchema,
  PresentationIntentSchema,
  PresentationOperationSchema,
  PresentationReceiptSchema,
  PresentationReferenceSchema,
  PresentationRequestSchema,
} from './scan-credentials.ts';
import { ScanHelpStateSchema } from './scan-help.ts';
import { KioskHostResultSchema } from './scan-hosts.ts';
import {
  KioskCodeSchema,
  KioskConfigSchema,
  KioskConfirmSchema,
  KioskHeartbeatResultSchema,
  KioskHeartbeatSchema,
  KioskLookupSchema,
  KioskPausedSchema,
  KioskStaffAdmitSchema,
  KioskStaffExitSchema,
  KioskStaffSessionSchema,
  KioskUnpairedSchema,
  KioskViewSchema,
  KioskWalkInSchema,
} from './scan-kiosk.ts';
import { KioskApprovePinSchema, KioskApproveSchema } from './scan-kiosk-approval.ts';
import { KioskDeskAdmitSchema, KioskDeskAdmittedSchema } from './scan-kiosk-profile-admit.ts';
import {
  KioskProfileAttemptActionResultSchema,
  KioskProfileAttemptActionSchema,
} from './scan-kiosk-profile-attempt.ts';
import { KioskDeskChallengeSchema, KioskDeskOpenSchema } from './scan-kiosk-profile-desk.ts';
import { ProfilePreflightResultSchema, ProfilePreflightSchema } from './scan-profile-checks.ts';
import {
  DeskCancelledSchema,
  DeskCancelSchema,
  DeskCaseSchema,
  DeskChallengeCancelledSchema,
  DeskChallengeCancelSchema,
  DeskChallengeResultSchema,
  DeskResolveResultSchema,
  DeskResolveSchema,
} from './scan-profile-desk.ts';

/** `POST /scan`: camera, HID or NFC only. No manual entry, no raw pass id. */
export const KioskScanSchema = z.strictObject({
  code: z.string().min(1).max(1024),
  method: z.enum(['camera', 'hid', 'nfc']),
  /** Names this scan, so a refusal can be raised to staff later as `kiosk_admit`. */
  scanId: IdSchema.optional(),
  /** The `scanId` of the refused read on screen; a read that is a staff badge approves that refusal instead of scanning. */
  approves: IdSchema.optional(),
});

/** `POST /scan/help`: the kiosk raises its own help or asks for an approval of its own scan. */
export const KioskHelpRaiseSchema = z.union([
  z.strictObject({ topic: z.literal('kiosk_help'), idempotencyKey: IdSchema }),
  z.strictObject({ topic: z.literal('kiosk_admit'), scanId: IdSchema, idempotencyKey: IdSchema }),
]);
/** `POST /scan/help` and `GET /scan/help/{id}` answer with this, never `ScanHelpRequestSchema`. */
export const KioskHelpViewSchema = z.strictObject({
  id: IdSchema,
  state: ScanHelpStateSchema,
  expiresAt: TimestampSchema,
  /** The `admit` handle once a `kiosk_admit` is approved (K-D18). */
  handle: z.string().min(1).max(128).optional(),
  onTheWay: z.boolean(),
});

/** `GET /scan/kiosk/roster`: hashes and state only, as the staff roster, with no group ordinals. */
export const KioskRosterSchema = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        h: z.string().regex(/^[0-9a-f]{32}$/),
        status: z.enum(['active', 'voided', 'removed']),
        state: z.enum(['in', 'out']).nullable(),
        day: z.boolean().optional(),
        /** As the staff roster's `refuse`. */
        refuse: RosterRefuseSchema.optional(),
      }),
    )
    .max(ROSTER_MAX_ENTRIES),
  cursor: z.string().max(128).nullable(),
  asOf: TimestampSchema,
  validUntil: TimestampSchema,
  sig: z.string().max(64).optional(),
});
/** `POST /scan/kiosk/batch`: reads queued while offline; check-in only, so no override or door verdict. */
export const KioskBatchRequestSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        idempotencyKey: UuidV7Schema,
        code: z.string().min(1).max(1024),
        method: KioskScanSchema.shape.method,
        clientTs: TimestampSchema,
      }),
    )
    .min(1)
    .max(50),
  roster: z
    .strictObject({ asOf: TimestampSchema, validUntil: TimestampSchema, sig: z.string().max(64) })
    .optional(),
});
export const KioskBatchResultSchema = z.strictObject({
  items: z.array(z.strictObject({ idempotencyKey: UuidV7Schema, synced: z.boolean() })),
});
/** `GET /scan/kiosk/live`: what the hub tells a kiosk. No rows, no names, no outcomes. */
export const KioskLiveEventSchema = z.strictObject({
  kind: z.enum(['handoff_opened', 'help_updated', 'config_changed', 'paused', 'resumed']),
  /** The kiosk's own handoff or help request. */
  id: IdSchema.optional(),
});
export const KioskLiveSnapshotSchema = z.strictObject({
  cursor: z.string().max(64).nullable(),
  events: z.array(KioskLiveEventSchema).max(50),
});
/** `POST /scan/kiosk/staff/lookup`, under the staff PIN session: handles only `…/staff/admit` accepts. */
export const KioskStaffLookupSchema = z.strictObject({ q: z.string().trim().min(2).max(80) });
export const KioskStaffLookupResultSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        handle: z.string().min(1).max(128),
        firstName: PlainLineSchema(24),
        lastInitial: z.string().min(1).max(2),
        serialTail: z.string().regex(/^[0-9]{2}$/),
      }),
    )
    .max(4),
});

type KioskEndpoint = {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  /** Null: no body, or a shared staff-session body that carries no scan data. */
  request: z.ZodType | null;
  response: z.ZodType | null;
  /** While the kiosk is paused: `refuse` (409 `KIOSK_PAUSED`) for guest actions, `answer` for what the paused screen and staff need. */
  paused: 'refuse' | 'answer';
};
const ep = (
  method: KioskEndpoint['method'],
  path: string,
  paused: KioskEndpoint['paused'],
  request: z.ZodType | null,
  response: z.ZodType | null,
): KioskEndpoint => ({ method, path, paused, request, response });

/**
 * The only device endpoints a kiosk may call (K-D2); anything else is 403 `KIOSK_NOT_ALLOWED`.
 * Each names the kiosk schemas it takes and answers with, never a staff one.
 */
export const KIOSK_ALLOWED_ENDPOINTS: readonly KioskEndpoint[] = [
  ep('GET', '/scan/kiosk/config', 'answer', null, KioskConfigSchema),
  ep('POST', '/scan/kiosk/heartbeat', 'answer', KioskHeartbeatSchema, KioskHeartbeatResultSchema),
  ep('POST', '/scan', 'refuse', KioskScanSchema, KioskViewSchema),
  ep(
    'POST',
    '/scan/profile-checks',
    'refuse',
    ProfilePreflightSchema,
    ProfilePreflightResultSchema,
  ),
  ep(
    'POST',
    '/scan/profile-checks/{id}/customer',
    'refuse',
    CustomerReviewCommandSchema,
    CustomerReviewResultSchema,
  ),
  ep('POST', '/scan/kiosk/lookup', 'refuse', KioskLookupSchema, KioskViewSchema),
  ep('POST', '/scan/kiosk/code', 'refuse', KioskCodeSchema, KioskViewSchema),
  ep('POST', '/scan/kiosk/confirm', 'refuse', KioskConfirmSchema, KioskViewSchema),
  ep('GET', '/scan/kiosk/hosts', 'refuse', null, KioskHostResultSchema),
  ep('POST', '/scan/kiosk/walk-in', 'refuse', KioskWalkInSchema, KioskViewSchema),
  ep('POST', '/scan/kiosk/handoff/{id}/revoke', 'answer', null, null),
  ep('GET', '/scan/kiosk/roster', 'refuse', null, KioskRosterSchema),
  ep('POST', '/scan/kiosk/batch', 'refuse', KioskBatchRequestSchema, KioskBatchResultSchema),
  ep('GET', '/scan/kiosk/live', 'answer', null, KioskLiveSnapshotSchema),
  ep('POST', '/scan/staff', 'answer', null, KioskStaffSessionSchema),
  ep('DELETE', '/scan/staff', 'answer', null, KioskStaffSessionSchema),
  // Badge sign-in and see-desk approval; step-up and override stay off.
  ep('POST', '/scan/staff/badge', 'answer', BadgeSignInSchema, KioskStaffSessionSchema),
  ep('POST', '/scan/staff/badge/pin', 'answer', BadgePinSchema, KioskStaffSessionSchema),
  ep('POST', '/scan/kiosk/approve/pin', 'refuse', KioskApprovePinSchema, KioskViewSchema),
  ep('POST', '/scan/kiosk/approve', 'refuse', KioskApproveSchema, KioskViewSchema),
  ep('GET', '/scan/device/type', 'answer', null, null),
  ep('POST', '/scan/device', 'answer', null, KioskStaffSessionSchema),
  ep(
    'POST',
    '/scan/kiosk/staff/lookup',
    'answer',
    KioskStaffLookupSchema,
    KioskStaffLookupResultSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-presentations/intent',
    'refuse',
    PresentationIntentRequestSchema,
    PresentationIntentSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-presentations',
    'refuse',
    PresentationRequestSchema,
    PresentationReceiptSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-presentations/status',
    'refuse',
    PresentationOperationSchema,
    PresentationReceiptSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-presentations/cancel',
    'refuse',
    PresentationReferenceSchema,
    PresentationReceiptSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/card-only/preview',
    'refuse',
    CardOnlyInputSchema,
    CardOnlyNoticeSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/card-only/save',
    'refuse',
    CardOnlySaveSchema,
    CardOnlyResultSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/card-only/view',
    'refuse',
    CardOnlyViewSchema,
    CardOnlyDisplaySchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/card-only/outcome',
    'refuse',
    CardOnlyOutcomeSchema,
    CardOnlyOutcomeResultSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/challenge/cancel',
    'refuse',
    DeskChallengeCancelSchema,
    DeskChallengeCancelledSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/cancel',
    'refuse',
    DeskCancelSchema,
    DeskCancelledSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/resolve',
    'refuse',
    DeskResolveSchema,
    DeskResolveResultSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/admit',
    'refuse',
    KioskDeskAdmitSchema,
    KioskDeskAdmittedSchema,
  ),
  ep('POST', '/scan/kiosk/staff/profile-desk/open', 'refuse', KioskDeskOpenSchema, DeskCaseSchema),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-desk/challenge',
    'refuse',
    KioskDeskChallengeSchema,
    DeskChallengeResultSchema,
  ),
  ep(
    'POST',
    '/scan/kiosk/staff/profile-attempt/action',
    'refuse',
    KioskProfileAttemptActionSchema,
    KioskProfileAttemptActionResultSchema,
  ),
  ep('POST', '/scan/kiosk/staff/admit', 'answer', KioskStaffAdmitSchema, KioskViewSchema),
  ep('POST', '/scan/kiosk/staff/pause', 'answer', null, KioskPausedSchema),
  ep('POST', '/scan/kiosk/staff/resume', 'answer', null, KioskPausedSchema),
  ep('POST', '/scan/kiosk/staff/exit', 'answer', KioskStaffExitSchema, KioskUnpairedSchema),
  ep('POST', '/scan/help', 'refuse', KioskHelpRaiseSchema, KioskHelpViewSchema),
  ep('POST', '/scan/help/{id}/cancel', 'answer', null, KioskHelpViewSchema),
  ep('GET', '/scan/help/{id}', 'answer', null, KioskHelpViewSchema),
];
