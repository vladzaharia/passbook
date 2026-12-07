import { z } from 'zod';
import { LiveCodeOutcomeSchema, PresentedCodeSchema } from './accepted-codes.ts';
import { IdSchema, pageOf, TimestampSchema } from './common.ts';
import { ScanOutcomeKindSchema, ScanReasonSchema, ScanRecordMethodSchema } from './scan.ts';
import { ScanResolveRequestSchema } from './scan-act.ts';
import { ScanDisplayReadSchema } from './scan-display.ts';
import { PassNoteSchema } from './scan-history.ts';
import { ScanFeedRowSchema } from './scanners.ts';
import { ScanRecordSchema } from './scanners-records.ts';

/** How long after an identify its "Check in now" may claim `origin.identifyId`. */
export const IDENTIFY_ORIGIN_WINDOW_MS = 120_000;
/** Passes one record lists (a tag linked to a person). */
export const IDENTIFY_PASS_CAP = 6;
/** Recent scans and person notes one record carries. */
export const IDENTIFY_RECENT_CAP = 5;
export const IDENTIFY_NOTE_CAP = 5;

export const IDENTIFY_ERROR_CODES = [
  'IDENTIFY_NOT_ALLOWED',
  'IDENTIFY_DEVICE',
  'IDENTIFY_ORIGIN',
  'IDENTIFY_KEY_REUSED',
] as const;
export const IdentifyErrorCodeSchema = z.enum(IDENTIFY_ERROR_CODES);
export type IdentifyErrorCode = z.infer<typeof IdentifyErrorCodeSchema>;
/**
 * `IDENTIFY_NOT_ALLOWED`: neither the staff member nor the device may identify.
 * `IDENTIFY_DEVICE`: a kiosk, customer screen, monitor or terminal.
 * `IDENTIFY_KEY_REUSED`: an idempotency key already used for another code, pass or start.
 * `IDENTIFY_ORIGIN`: an act's `origin.identifyId` is stale, foreign, used or not for this pass.
 */
export const IDENTIFY_ERROR_STATUS: Record<IdentifyErrorCode, 403 | 409> = {
  IDENTIFY_NOT_ALLOWED: 403,
  IDENTIFY_DEVICE: 403,
  IDENTIFY_ORIGIN: 409,
  IDENTIFY_KEY_REUSED: 409,
};

/** Where the identify started: a read, a name search pick, or a help request's Open record. */
export const IdentifyViaSchema = z.enum(['scan', 'lookup', 'help']);
export type IdentifyVia = z.infer<typeof IdentifyViaSchema>;
export const IdentifyOutcomeSchema = z.enum(['identified', 'not_found', 'refused']);
export type IdentifyOutcome = z.infer<typeof IdentifyOutcomeSchema>;

/** `POST /scan/identify`: the resolve request, plus where it started. Read-only: it never admits. */
export const ScanIdentifyRequestSchema = ScanResolveRequestSchema.extend({
  via: IdentifyViaSchema,
  /** A claimer's rescan for an open or claimed help request: links this identify to it. */
  helpRequestId: IdSchema.optional(),
})
  .strict()
  .refine((value) => value.helpRequestId === undefined || value.via === 'help', {
    path: ['helpRequestId'],
    message: "helpRequestId only with via 'help'",
  });
export type ScanIdentifyRequest = z.infer<typeof ScanIdentifyRequestSchema>;

/** What the session and staff sign-in carry: the server's answer, never recomputed by the client. */
export const ScanIdentifyAccessSchema = z.object({
  allowed: z.boolean(),
  start: z.enum(['check_in', 'identify']),
});
export type ScanIdentifyAccess = z.infer<typeof ScanIdentifyAccessSchema>;

/** Only what a door verdict card already shows this role. */
export const IdentifyHolderSchema = z.object({
  title: z.string(),
  subtitle: z.string().nullable(),
  /** Only when the display shows a photo and the role may see it. */
  photoUrl: z.string().nullable(),
  display: ScanDisplayReadSchema.nullable(),
});
export const IdentifyActionSchema = z.object({
  id: z.literal('check_in'),
  label: z.string(),
  allowed: z.boolean(),
  reason: ScanReasonSchema.optional(),
});
export const IdentifyPassSchema = z.object({
  passId: IdSchema,
  title: z.string(),
  status: z.enum(['active', 'voided', 'expired', 'removed']),
  validity: z.object({ from: TimestampSchema.nullable(), until: TimestampSchema.nullable() }),
  /** A neutral fact, never a warning. */
  inNow: z.object({ since: TimestampSchema }).nullable(),
  /** What was read (`accepted-codes.ts`); absent on a name search. */
  code: PresentedCodeSchema.optional(),
  /** Only when the pass has LiveCode, as the scan outcome's. */
  liveCode: LiveCodeOutcomeSchema.optional(),
  actions: z.array(IdentifyActionSchema).max(1),
});
export const IdentifyRecentSchema = z.object({
  scanId: IdSchema,
  at: TimestampSchema,
  actionLabel: z.string(),
  outcome: ScanOutcomeKindSchema,
  scannerName: z.string(),
});
export const IdentifyRecordSchema = z.object({
  holder: IdentifyHolderSchema,
  passes: z.array(IdentifyPassSchema).min(1).max(IDENTIFY_PASS_CAP),
  recent: z.array(IdentifyRecentSchema).max(IDENTIFY_RECENT_CAP),
  /** Desk and up, or staff allowed to identify; absent otherwise. Newest first, plus the total. */
  notes: z
    .object({
      items: z.array(PassNoteSchema).max(IDENTIFY_NOTE_CAP),
      total: z.number().int().nonnegative(),
    })
    .optional(),
});

/** A `record` only when `identified`: never on `not_found` or a refusal (`rolling_static` must not name the pass). */
export const IdentifyResultSchema = z
  .object({
    id: IdSchema,
    at: TimestampSchema,
    outcome: IdentifyOutcomeSchema,
    reason: ScanReasonSchema.optional(),
    record: IdentifyRecordSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.record && value.outcome !== 'identified') {
      ctx.addIssue({ code: 'custom', path: ['record'], message: 'record only when identified' });
    }
  });
export type IdentifyResult = z.infer<typeof IdentifyResultSchema>;
export type IdentifyRecord = z.infer<typeof IdentifyRecordSchema>;

/** For API keys with `scans:read`: ids only, no pass titles or staff names. */
export const ScanIdentifyFeedRowSchema = z.object({
  id: IdSchema,
  at: TimestampSchema,
  kind: z.literal('identify'),
  outcome: IdentifyOutcomeSchema,
  reason: ScanReasonSchema.nullable(),
  via: IdentifyViaSchema,
  method: ScanRecordMethodSchema.nullable(),
  passId: IdSchema.nullable(),
  templateId: IdSchema.nullable(),
  scannerId: IdSchema.nullable(),
  scannerName: z.string().nullable(),
  /** The check-in made from this record, if any. */
  usedScanId: IdSchema.nullable(),
});
/** One Activity row: who identified whom, where. */
export const ScanIdentifyRowSchema = ScanIdentifyFeedRowSchema.extend({
  passTitle: z.string().nullable(),
  templateName: z.string().nullable(),
  staffId: IdSchema.nullable(),
  staffName: z.string().nullable(),
  apiKeyId: IdSchema.nullable(),
  helpRequestId: IdSchema.nullable(),
});
export type ScanIdentifyRow = z.infer<typeof ScanIdentifyRowSchema>;
export const ScanIdentifyListSchema = pageOf(ScanIdentifyRowSchema);
/** API keys: `GET /api/v1/scans?kind=identify`. */
export const ScanIdentifyFeedSchema = pageOf(ScanIdentifyFeedRowSchema);
/** API keys: `GET /api/v1/scans?kind=all`, told apart by `kind`. */
export const ScanActivityFeedSchema = pageOf(
  z.union([ScanIdentifyFeedRowSchema, ScanFeedRowSchema]),
);
/** `GET /api/v1/scans?kind=all`: scans and identifies, newest first, told apart by `kind`. */
export const ScanActivityListSchema = pageOf(z.union([ScanIdentifyRowSchema, ScanRecordSchema]));
