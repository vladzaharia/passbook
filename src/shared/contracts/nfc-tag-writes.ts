import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { TagProgramBindRefusalSchema } from './nfc-tag-programs.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import { TagBindingSchema, TagScopeSchema } from './nfc-tags.ts';
import { TagRecordRefSchema } from './tag-records.ts';

/**
 * Linking or writing a Basic tag (design `native-apps/design.md` §1.4). The source holds the tag and reports
 * a full `TagRead`; the server decides the tier from the read, the org policy, the plan and the keysets;
 * the source writes, reads back and locks; `complete` verifies the read-back and binds. No key crosses the
 * wire: a password lock sends the per-tag PWD and PACK to the device that writes them, over TLS, and they
 * are stored sealed.
 *
 * Routes: `POST /scan/tags/writes` (start), `POST /scan/tags/writes/{id}/complete` and `.../abort`. Writes start
 * on a paired device only; the Console and API keys have no direct write route.
 */

/** `secure` continues into `POST /scan/tag-programs`; `basic` writes the link; `link` binds by ID only. */
export const TagWriteTierSchema = z.enum(['secure', 'basic', 'link']);
export type TagWriteTier = z.infer<typeof TagWriteTierSchema>;
/** `password` is the reversible NTAG21x write-protect; `permanent` sets lock bits and is for an org admin or a platform admin only. */
export const TagLockSchema = z.enum(['none', 'password', 'permanent']);
export type TagLock = z.infer<typeof TagLockSchema>;
const LOCK_RANK: Record<TagLock, number> = { none: 0, password: 1, permanent: 2 };
/**
 * `complete` refuses a `lockApplied` stronger than the planned lock (a client cannot claim more than the server
 * asked for) and stores the reported one. AUTHLIM is always 0 on password locks: bad attempts never lock a tag out.
 */
export const lockWithinPlan = (planned: TagLock, applied: TagLock): boolean =>
  LOCK_RANK[applied] <= LOCK_RANK[planned];
export const TagWriteStateSchema = z.enum(['started', 'completed', 'aborted', 'expired']);

/** Stable codes of the write service, beside the shared `TAG_*` ones (`TAG_MISMATCH`, `TAG_LOST`). */
export const TAG_WRITE_ERROR_CODES = [
  'TAG_READ_ONLY',
  'TAG_TOO_SMALL',
  'TAG_UNSUPPORTED',
  'TAG_READBACK_MISMATCH',
  'TAG_WRITE_BUSY',
  'TAG_WRITE_EXPIRED',
  'TAG_LOCK_FORBIDDEN',
] as const;
export const TagWriteErrorCodeSchema = z.enum(TAG_WRITE_ERROR_CODES);
export type TagWriteErrorCode = z.infer<typeof TagWriteErrorCodeSchema>;

const Hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-fA-F]{${bytes * 2}}$`));

/** What the pass or person gets the tag: the same target as a program's `bind`. */
export const TagWriteBindSchema = z.strictObject({ passId: IdSchema, scope: TagScopeSchema });

/** `POST /scan/tags/writes`: the read, the target, the lock the operator chose and an idempotency key. */
export const TagWriteStartSchema = z.strictObject({
  tag: TagReadSchema,
  /** `permanent` is refused unless the caller is an org admin or a platform admin. */
  lock: TagLockSchema.default('none'),
  typeId: IdSchema.optional(),
  idem: z.string().min(8).max(100),
  bind: TagWriteBindSchema,
});
export type TagWriteStart = z.infer<typeof TagWriteStartSchema>;

/** What the server decided. `payload` and `lock` are what the source writes; both are null for `secure` and `link`. */
export const TagWriteStartedSchema = z.object({
  /** The write id: the `hold` of a `write` session or `readerArm`. */
  id: IdSchema,
  tier: TagWriteTierSchema,
  expiresAt: TimestampSchema,
  /** One NDEF URI record, `https://passbook.mobile/t/<ref>`; never the pass's capability link. */
  payload: z.strictObject({ type: z.literal('U'), value: z.string().max(200) }).nullable(),
  /** The signed record to write after the link (a native `B` record). Null for the `link` tier, a chip too small, records off or an unreadable UID. */
  record: TagRecordRefSchema.nullable().optional(),
  lock: TagLockSchema,
  /** For `lock: 'password'`: 4-byte PWD and 2-byte PACK, hex. Sealed at rest; never logged. */
  password: z.strictObject({ pwd: Hex(4), pack: Hex(2) }).nullable(),
  /**
   * Passwords an earlier write may have left on this tag, newest completed first, then attempts newest first:
   * try each to open the tag before the rewrite. Only for a Desk or Manager device, an org admin or a platform
   * admin, and only in the start response; omitted when there are none. Never logged.
   */
  previousPasswords: z
    .array(z.strictObject({ pwd: Hex(4), pack: Hex(2) }))
    .max(4)
    .optional(),
});
export type TagWriteStarted = z.infer<typeof TagWriteStartedSchema>;

/** `POST /scan/tags/writes/{id}/complete`: the tag read back after the write and lock. */
export const TagWriteCompleteSchema = z.strictObject({
  readback: TagReadSchema,
  /** The lock the source applied: never stronger than planned (`lockWithinPlan`), stored as reported; weaker when the chip refused it. */
  lockApplied: TagLockSchema,
});
export type TagWriteComplete = z.infer<typeof TagWriteCompleteSchema>;

export const TagWriteDoneSchema = z.object({
  state: TagWriteStateSchema,
  tier: TagWriteTierSchema,
  tag: z.object({ id: IdSchema, hint: z.string().regex(/^[0-9A-F]{4}$/) }).nullable(),
  binding: TagBindingSchema.nullable(),
  /** Why the tag was written but not assigned. */
  refusal: TagProgramBindRefusalSchema.nullable(),
});
export type TagWriteDone = z.infer<typeof TagWriteDoneSchema>;

/** `POST /scan/tags/writes/{id}/abort`. */
export const TagWriteAbortSchema = z.strictObject({
  reason: z.enum(['moved', 'cancelled', 'failed']),
  code: TagWriteErrorCodeSchema.optional(),
});
export type TagWriteAbort = z.infer<typeof TagWriteAbortSchema>;
