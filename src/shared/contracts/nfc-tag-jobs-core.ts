import { z } from 'zod';
import { IdSchema, ModeSchema, TimestampSchema } from './common.ts';
import { TAG_ERROR_CODES } from './nfc-tag-errors.ts';
import { TAG_PROGRAM_ERROR_CODES } from './nfc-tag-programs.ts';
import { TAG_HOLD_REFUSALS, TAG_WRITE_ERROR_CODES, TagLockSchema } from './nfc-tag-writes.ts';
import { TagScopeSchema } from './nfc-tags.ts';

/**
 * Console-driven tag writes (design `native-apps/console-writes.md`, decision
 * `2026-12-04-tag-writes-from-console`). A tag job is created in the Console or through the API, addressed to
 * one paired device, and is the only source of target, binding scope, lock and count. The device sends only
 * the tag it holds (`ScanTagJobStartSchema`). Frozen after CW-P0.
 */

export const TAG_JOB_KINDS = ['write', 'spares', 'rekey', 'key'] as const;
/** `write`: one pass. `spares`: unbound tags. `rekey`: one Secure tag, live mode only. `key`: factory NTAG 424s keyed through the page, live mode only (`blank-keying.md`). */
export const TagJobKindSchema = z.enum(TAG_JOB_KINDS);
export type TagJobKind = z.infer<typeof TagJobKindSchema>;

/** `pending` until the device shows it, `active` while tags are written; the rest are final. */
export const TAG_JOB_STATES = [
  'pending',
  'active',
  'done',
  'cancelled',
  'expired',
  'failed',
] as const;
export const TagJobStateSchema = z.enum(TAG_JOB_STATES);
export type TagJobState = z.infer<typeof TagJobStateSchema>;
export const isLiveTagJobState = (state: TagJobState): boolean =>
  state === 'pending' || state === 'active';

/** Who ended the job: the Console user or API key that made it, the device (Cancel), or the system (device change, expiry). */
export const TagJobEndedBySchema = z.enum(['creator', 'device', 'system']);

/** `spares` count bounds. */
export const TAG_JOB_SPARES_MAX = 50;
/** A job that has not been shown by the device in 90 s expires; the hard cap is 15 min (§1.1). */
export const TAG_JOB_PENDING_MS = 90_000;
export const TAG_JOB_IDLE_MS = 120_000;
export const TAG_JOB_MAX_MS = 15 * 60_000;
/** At most this many starts per tag in one job, so a landed seal stays inside the retention bound; the next is refused `TAG_JOB_TAG_RETRIES`. */
export const TAG_JOB_STARTS_PER_TAG = 3;

/** Four hex digits from the organization- and mode-scoped tag reference. */
export const TagHintSchema = z.string().regex(/^[0-9A-F]{4}$/);

/** Stable codes of the job service, beside `TAG_WRITE_ERROR_CODES` and `TAG_ERROR_CODES`. */
export const TAG_JOB_ERROR_CODES = [
  'TAG_JOB_REQUIRED',
  'TAG_JOB_ENDED',
  'TAG_JOB_REVOKED',
  'TAG_JOB_MISMATCH',
  'TAG_DEVICE_BUSY',
  'TAG_DEVICE_UNREACHABLE',
  'TAG_NOT_KEYED',
  'TAG_PASSWORD_LOCKED',
  'TAG_JOB_TAG_RETRIES',
  'TAG_REKEY_LIVE_ONLY',
  'TAG_KEY_LIVE_ONLY',
  'TAG_KEYSET_REQUIRED',
  'TAG_DEVICE_CANNOT_KEY',
  'TAG_KEY_CAP_REACHED',
] as const;
export const TagJobErrorCodeSchema = z.enum(TAG_JOB_ERROR_CODES);
export type TagJobErrorCode = z.infer<typeof TagJobErrorCodeSchema>;
type AnyTagJobCode =
  | (typeof TAG_JOB_ERROR_CODES)[number]
  | (typeof TAG_WRITE_ERROR_CODES)[number]
  | (typeof TAG_ERROR_CODES)[number]
  | (typeof TAG_PROGRAM_ERROR_CODES)[number]
  | (typeof TAG_HOLD_REFUSALS)[number];
/** Any code a job can end with. */
export const TagJobAnyErrorCodeSchema = z.enum([
  ...new Set([
    ...TAG_JOB_ERROR_CODES,
    ...TAG_WRITE_ERROR_CODES,
    ...TAG_ERROR_CODES,
    ...TAG_PROGRAM_ERROR_CODES,
    ...TAG_HOLD_REFUSALS,
  ]),
] as [AnyTagJobCode, ...AnyTagJobCode[]]);

/**
 * `POST /nfc/tag-jobs`. Per kind:
 * - `write`: `passId` required; `binding` defaults to `pass`; no `count`, no `tagId`.
 * - `spares`: `count` 1-50 required; no `passId`, `binding` or `tagId`.
 * - `rekey`: `tagId` required, and it targets the org's current live keyset (no `keysetId`); no `passId`, `binding` or `count`; `lock` must be `none`.
 * - `key`: `keysetId` optional (a `page_keying` keyset; absent means the org's only one); no `tagId`; `passId` and `binding` both or neither (with both, `count` is 1; with neither, `count` 1-50 spares); `lock` must be `none`.
 * `lock: permanent` is `org:manage` or platform admin, Console only (the service enforces it).
 */
export const CreateTagJobSchema = z
  .strictObject({
    deviceId: IdSchema,
    kind: TagJobKindSchema,
    passId: IdSchema.optional(),
    binding: TagScopeSchema.optional(),
    count: z.number().int().min(1).max(TAG_JOB_SPARES_MAX).optional(),
    tagId: IdSchema.optional(),
    /** `rekey` refuses it (the current live keyset); `key` names a `page_keying` keyset. */
    keysetId: IdSchema.optional(),
    lock: TagLockSchema.default('none'),
    /** Test only. The device waits for a signed Basic record before showing this job. */
    compact: z.literal(true).optional(),
  })
  .superRefine((job, ctx) => {
    const bad = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (job.compact && (job.kind !== 'write' || job.binding !== 'pass' || job.lock !== 'none'))
      bad('compact', 'A compact Test write needs a pass and no lock.');
    if (job.kind === 'write') {
      if (job.passId === undefined) bad('passId', 'A write job needs a pass.');
      if (job.count !== undefined) bad('count', 'A write job writes one tag.');
      if (job.tagId !== undefined) bad('tagId', 'A write job has no target tag.');
      if (job.keysetId !== undefined) bad('keysetId', 'A write job has no keyset.');
    } else if (job.kind === 'spares') {
      if (job.count === undefined) bad('count', 'A spares job needs a count.');
      if (job.passId !== undefined) bad('passId', 'Spare tags are not bound to a pass.');
      if (job.binding !== undefined) bad('binding', 'Spare tags are not bound.');
      if (job.tagId !== undefined) bad('tagId', 'A spares job has no target tag.');
      if (job.keysetId !== undefined) bad('keysetId', 'A spares job has no keyset.');
    } else if (job.kind === 'rekey') {
      if (job.tagId === undefined) bad('tagId', 'A rekey job needs a tag.');
      if (job.passId !== undefined) bad('passId', 'A rekey job has no pass.');
      if (job.binding !== undefined) bad('binding', 'A rekey job has no binding.');
      if (job.count !== undefined) bad('count', 'A rekey job handles one tag.');
      if (job.lock !== 'none') bad('lock', 'A rekey job does not lock.');
      if (job.keysetId !== undefined) bad('keysetId', 'A rekey job uses the current keyset.');
    } else {
      if (job.tagId !== undefined) bad('tagId', 'A key job is for tags the org does not have.');
      if ((job.passId === undefined) !== (job.binding === undefined))
        bad('binding', 'Give a pass and a binding, or neither.');
      if (job.passId !== undefined && job.count !== undefined && job.count !== 1)
        bad('count', 'A key job with a pass keys one tag.');
      if (job.lock !== 'none') bad('lock', 'A key job does not lock.');
    }
  });
export type CreateTagJob = z.infer<typeof CreateTagJobSchema>;

/** The Console's and API's view of a job. */
export const TagJobSchema = z.object({
  id: IdSchema,
  kind: TagJobKindSchema,
  state: TagJobStateSchema,
  mode: ModeSchema,
  deviceId: IdSchema,
  deviceName: z.string(),
  passId: IdSchema.nullable(),
  passTitle: z.string().nullable(),
  tagId: IdSchema.nullable(),
  /** A `key` job's page keyset; null for the other kinds. */
  keysetId: IdSchema.nullable().default(null),
  binding: TagScopeSchema.nullable(),
  lock: TagLockSchema,
  /** Fixed at creation, including while the issuer is preparing the image. */
  compact: z.literal(true).optional(),
  /** Present only for an active record verified by this completed Test job. */
  recordId: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  targetCount: z.number().int().min(1).max(TAG_JOB_SPARES_MAX),
  doneCount: z.number().int().min(0).max(TAG_JOB_SPARES_MAX),
  /** The scoped hints for tags finished so far. */
  hints: z.array(TagHintSchema).max(TAG_JOB_SPARES_MAX).default([]),
  /** A `rekey` job's tag, so staff pick the right fob. */
  tagHint: TagHintSchema.nullable(),
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema,
  /** The device fetched the job and shows it. */
  shownAt: TimestampSchema.nullable(),
  /** The last call the device made for this job; the Console flags "isn't responding" after 15 s. */
  lastDeviceAt: TimestampSchema.nullable(),
  endedAt: TimestampSchema.nullable(),
  endedBy: TagJobEndedBySchema.nullable(),
  errorCode: TagJobAnyErrorCodeSchema.nullable(),
  /** The newest item the device started, so the Console can tell waiting from writing from failed. */
  lastItem: z
    .object({
      via: z.enum(['write', 'program', 'link']),
      state: z.enum(['started', 'completed', 'aborted', 'expired']),
      reason: z.enum(['moved', 'cancelled', 'failed']).nullable(),
      errorCode: TagJobAnyErrorCodeSchema.nullable(),
      at: TimestampSchema,
    })
    .nullable(),
  /** The Console asked the device to leave a busy scan. */
  takeOver: z.boolean(),
});
export type TagJob = z.infer<typeof TagJobSchema>;

/** Console and API paths (under `/api/v1`). */
export const TAG_JOBS_PATH = '/nfc/tag-jobs';
export const TAG_DEVICES_PATH = '/nfc/tag-devices';
export const tagJobPath = (id: string): string => `${TAG_JOBS_PATH}/${encodeURIComponent(id)}`;
export const tagJobCancelPath = (id: string): string => `${tagJobPath(id)}/cancel`;
export const tagJobTakeOverPath = (id: string): string => `${tagJobPath(id)}/take-over`;
