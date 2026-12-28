import { z } from 'zod';
import { IdSchema, ModeSchema, TimestampSchema } from './common.ts';
import {
  TAG_JOB_SPARES_MAX,
  TagHintSchema,
  TagJobKindSchema,
  TagJobStateSchema,
} from './nfc-tag-jobs-core.ts';
import { TagProgramResultSchema, TagProgramStartSchema } from './nfc-tag-programs.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import { TagLockSchema, TagWriteStartedSchema } from './nfc-tag-writes.ts';
import { TagScopeSchema } from './nfc-tags.ts';
import { KEY_TRANSPORTS, ReaderModelSchema } from './reader-bridge.ts';

/** `PUT /scan/tag-devices/me`, scanner cookie. Stored outside the config revision (design D16). */
export const SCAN_TAG_DEVICE_ME_PATH = '/scan/tag-devices/me';
/** `GET /scan/tag-jobs/current`: the device's authority for what to do now. */
export const SCAN_TAG_JOB_CURRENT_PATH = '/scan/tag-jobs/current';
const scanJobPath = (id: string): string => `/scan/tag-jobs/${encodeURIComponent(id)}`;
export const scanTagJobShownPath = (id: string): string => `${scanJobPath(id)}/shown`;
export const scanTagJobTagsPath = (id: string): string => `${scanJobPath(id)}/tags`;
export const scanTagJobCancelPath = (id: string): string => `${scanJobPath(id)}/cancel`;

/** One way a device can write a tag (§2.1). The report schemas strip unknown fields, so a later shell's report still parses after a rollback. */
export const TagWriteSourceSchema = z.object({
  source: z.enum(['builtin', 'reader']),
  transport: z.enum(['nfc', 'web-nfc', 'usb', 'bluetooth']),
  model: ReaderModelSchema.optional(),
  tiers: z.array(z.enum(['basic', 'link', 'secure'])).max(3),
  /** PWD/PACK and lock bits under a hold. */
  lockable: z.boolean(),
  /** The P6 relay. */
  program: z.boolean(),
  /** The shell verifies holds. When false the server caps the source at lock `none` and refuses `rekey`. */
  holdVerified: z.boolean(),
  /** The shell lifts the zero-key refusal for one server-named frame (`tagBlankLift`). Set by the page only when the shell lists that feature; absent means no. */
  keying: z.boolean().optional(),
});
export type TagWriteSource = z.infer<typeof TagWriteSourceSchema>;
export const TagWriteCapabilitySchema = z.object({
  sources: z.array(TagWriteSourceSchema).max(8),
});
export type TagWriteCapability = z.infer<typeof TagWriteCapabilitySchema>;
/** The body of `PUT /scan/tag-devices/me`. */
export const TagDeviceReportSchema = z.object({ tagWrite: TagWriteCapabilitySchema });

/** Why a device cannot take a job, in the order the server checks (§2.3). */
export const TAG_DEVICE_UNAVAILABLE = [
  'type',
  'mode',
  'offline',
  'stale',
  'no_write',
  'requests_off',
  'busy',
] as const;
export const TagDeviceUnavailableSchema = z.enum(TAG_DEVICE_UNAVAILABLE);

/** `GET /nfc/tag-devices?kind=&lock=`. */
export const TagDeviceQuerySchema = z.object({
  kind: TagJobKindSchema.optional(),
  lock: TagLockSchema.optional(),
});
export const TagDeviceSchema = z.object({
  id: IdSchema,
  name: z.string(),
  sessionName: z.string().nullable(),
  mode: ModeSchema,
  role: z.enum(['door', 'desk', 'manager']).nullable(),
  /** A door Scanner: labelled "At a door". */
  atDoor: z.boolean(),
  online: z.boolean(),
  /** Null when the device can take the job. */
  unavailable: TagDeviceUnavailableSchema.nullable(),
  sources: z.array(TagWriteSourceSchema).max(8),
  reportedAt: TimestampSchema.nullable(),
  lastUsedAt: TimestampSchema.nullable(),
});
export type TagDevice = z.infer<typeof TagDeviceSchema>;

/** What the device shows for its job. The pass title and the holder's initials only (L12). */
export const ScanTagJobSchema = z.object({
  id: IdSchema,
  kind: TagJobKindSchema,
  state: TagJobStateSchema,
  passTitle: z.string().nullable(),
  /** A `rekey` job's tag. A `key` job shows `kind: 'key'`, `n of m` from the counts, and the pass title and initials when bound. */
  tagHint: TagHintSchema.nullable(),
  holderInitials: z.string().max(4).nullable(),
  binding: TagScopeSchema.nullable(),
  lock: TagLockSchema,
  targetCount: z.number().int().min(1).max(TAG_JOB_SPARES_MAX),
  doneCount: z.number().int().min(0).max(TAG_JOB_SPARES_MAX),
  requestedByName: z.string().nullable(),
  expiresAt: TimestampSchema,
  /** Leave a busy scan now. */
  takeOver: z.boolean(),
  /** This Test job has an issuer-reserved Basic record. */
  compact: z.literal(true).optional(),
});
export type ScanTagJob = z.infer<typeof ScanTagJobSchema>;
/** `GET /scan/tag-jobs/current`. */
export const ScanTagJobCurrentSchema = z.object({ job: ScanTagJobSchema.nullable() });

/**
 * `POST /scan/tag-jobs/{jobId}/tags`. The device sends only the tag: a `bind`, `lock`, `typeId`, `passId`
 * or `count` is refused, because the server takes all of them from the job (D4).
 */
export const ScanTagJobStartSchema = z.strictObject({
  idem: z.string().min(8).max(100),
  read: TagReadSchema,
  /** Explicit operator consent to program this job’s signed image. */
  compact: z.literal(true).optional(),
});
export type ScanTagJobStart = z.infer<typeof ScanTagJobStartSchema>;

/**
 * `POST /scan/tag-programs` for a `rekey` job: P6's tag answers plus `jobId`. Purpose, keyset and scope come
 * from the job.
 */
export const TagJobProgramStartSchema = TagProgramStartSchema.omit({
  scope: true,
  purpose: true,
  keysetId: true,
}).extend({
  jobId: IdSchema,
  /** A `key` job's keying row from `/keyings`; the server requires it for `key`. */
  keyingId: IdSchema.optional(),
});
export type TagJobProgramStart = z.infer<typeof TagJobProgramStartSchema>;

/** What a job's program ends with: the read-back after the script. The job gives the bind and scope (D4). */
export const TagJobProgramResultSchema = TagProgramResultSchema.omit({
  scope: true,
  bind: true,
}).extend({ jobId: IdSchema });
export type TagJobProgramResult = z.infer<typeof TagJobProgramResultSchema>;

/**
 * `POST /scan/tag-jobs/{jobId}/keyings` (a `key` job, step 2): the tag's own answers, the transport required.
 * The answer's `holdId` is the keying row id; the shell fetches that hold before part 1.
 */
export const TagJobKeyingStartSchema = z.strictObject({
  idem: z.string().min(8).max(100),
  uid: TagProgramStartSchema.shape.uid,
  version: TagProgramStartSchema.shape.version,
  sig: TagProgramStartSchema.shape.sig,
  transport: z.enum(KEY_TRANSPORTS),
});
export type TagJobKeyingStart = z.infer<typeof TagJobKeyingStartSchema>;
export const TagJobKeyingSchema = z.object({ holdId: IdSchema, expiresAt: TimestampSchema });
export type TagJobKeying = z.infer<typeof TagJobKeyingSchema>;

const Hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-fA-F]{${bytes * 2}}$`));
/** An earlier password this tag may carry, tried by the device in order (§4.1). Never logged. */
export const TagPreviousPasswordSchema = z.strictObject({ pwd: Hex(4), pack: Hex(2) });
export const TAG_PREVIOUS_PASSWORDS_MAX = 8;

/** A started item: the NX9b start response, plus the candidates the device may try on a tag it did not seal. */
export const ScanTagJobStartedSchema = TagWriteStartedSchema.extend({
  /** Where `previousPasswords` came from: this job's own earlier attempt, or retained seals. */
  passwordSource: z.enum(['own', 'retained']).optional(),
  /** First start of a hold only; never on an idem replay. */
  previousPasswords: z.array(TagPreviousPasswordSchema).max(TAG_PREVIOUS_PASSWORDS_MAX).optional(),
});
export type ScanTagJobStarted = z.infer<typeof ScanTagJobStartedSchema>;
/** A prepared Secure spare, bound by the job's SUN bind: no write row, no hold (§1.4). */
export const ScanTagJobLinkedSchema = z.object({
  linked: z.literal(true),
  tier: z.literal('secure'),
  hint: TagHintSchema,
  scope: TagScopeSchema,
  bindingId: IdSchema,
});
export const ScanTagJobStartResponseSchema = z.union([
  ScanTagJobLinkedSchema,
  ScanTagJobStartedSchema,
]);
export type ScanTagJobStartResponse = z.infer<typeof ScanTagJobStartResponseSchema>;
