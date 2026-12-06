import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { TagProgramBindRefusalSchema } from './nfc-tag-programs.ts';
import { TagReadSchema, TagUidSchema } from './nfc-tag-read.ts';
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

/** The longest a native hold check may keep a write or program window open, whatever `expiresAt` says. */
export const TAG_HOLD_MAX_WINDOW_MS = 5 * 60_000;
/**
 * Shells convert the verified `expiresAt` into a deadline on a MONOTONIC clock (`ProcessInfo.systemUptime`,
 * `SystemClock.elapsedRealtime`) at verification time (`deadline = now_monotonic + (expiresAt - nowMs)`) and
 * enforce that, so changing the device clock cannot extend the window. `expiresAt` itself is device wall time.
 */
/** The server's hold id: a UUIDv7. Bridge ops carry nothing else as a `hold`, so a page cannot steer the hold path with `..` or `/`. */
export const HoldIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
/** Request header of the hold fetch: the UID of the tag the shell holds, hex as `TagUidSchema`; never in the URL. */
export const TAG_HOLD_UID_HEADER = 'x-tag-uid';
/** The `features` entry of a shell that does the native hold check (`tagSessionHold`, `readerArm` with `session`). The page sends those only when the shell lists it. */
export const TAG_HOLD_FEATURE = 'tagHold';
/** `GET /scan/tags/writes/{id}/hold`, scanner session only; also answers program holds (`modules/nfc/program-hold.ts`). The shell sends the UID of the tag it holds in `TAG_HOLD_UID_HEADER` (the server stores no UID) and the server answers 404 unless it matches the hold's tag. */
export const tagHoldPath = (id: string): string =>
  `/scan/tags/writes/${encodeURIComponent(id)}/hold`;

/**
 * The server's own statement of a hold, fetched by the shell itself (the scanner session, read from the
 * shell's cookie store; the pinned origin, never a page-supplied URL). The server answers 404 when the hold is
 * not this scanner's, is not `started`, or has expired, so a `200` is always a live hold. A page cannot invent
 * one. `lock` is what the shell may apply: `password` allows the PWD, PACK and config pages, `permanent` also
 * the lock bits; program holds carry `none`. `chip` is informational: shells never take the chip from it,
 * they map their own `GET_VERSION` answer (`type2ChipFromVersion`).
 */
export const TagHoldSchema = z
  .strictObject({
    id: IdSchema,
    intent: z.enum(['write', 'program']),
    uid: TagUidSchema,
    chip: z
      .string()
      .max(40)
      .regex(/^[\x20-\x7E]*$/)
      .optional(),
    lock: TagLockSchema,
    expiresAt: TimestampSchema,
    state: z.literal('started'),
    /** `blank`: a zero-key part 2 may be lifted for one frame (needs `challenge` and `part2Sha256`); `rekey`: a keyed tag. */
    purpose: z.enum(['rekey', 'blank']).optional(),
    /** E(RndB), the card's 16-byte answer to part 1, which the server built part 2 against; both with `part2Sha256` or neither. */
    challenge: Hex(16).optional(),
    /** SHA-256 of the 32 data bytes of part 2 (not the APDU). */
    part2Sha256: Hex(32).describe('SHA-256 of the part-2 frame the hold allows, hex').optional(),
  })
  .refine(
    (h) =>
      (h.challenge === undefined) === (h.part2Sha256 === undefined) &&
      (h.challenge === undefined || h.purpose !== undefined) &&
      (h.purpose === undefined || h.intent === 'program'),
    'A bind is a challenge and a part 2 hash together, a purpose is only on a program hold, and a bind needs a purpose.',
  );
export type TagHold = z.infer<typeof TagHoldSchema>;

/**
 * The one parse shells match: the 200 body of the hold fetch, or null (the shell answers `HOLD_UNVERIFIED`).
 * A non-200 status (404 included), an offline fetch and a body that does not parse are all `HOLD_UNVERIFIED`.
 * Strict: no extra key, `state` exactly `started`, `intent` write or program, a known `lock`, `uid` hex,
 * `expiresAt` a non-negative integer (no default, no truncation of `1.5`, no number from a string).
 */
export function parseTagHold(body: unknown): TagHold | null {
  const r = TagHoldSchema.safeParse(body);
  return r.success ? r.data : null;
}

/** Why a shell refused to act on a hold. `HOLD_UNVERIFIED`: no cookie, offline, 404, or a body that does not parse. */
export const TAG_HOLD_REFUSALS = [
  'HOLD_UNVERIFIED',
  'HOLD_UID_MISMATCH',
  'HOLD_INTENT_MISMATCH',
  'HOLD_EXPIRED',
] as const;
export const TagHoldRefusalSchema = z.enum(TAG_HOLD_REFUSALS);
export type TagHoldRefusal = z.infer<typeof TagHoldRefusalSchema>;
/** Bridge replies add `SESSION_NOT_READ`: the session or card named is not a live, un-upgraded read session. */
export const TagHoldFailureSchema = z.enum([...TAG_HOLD_REFUSALS, 'SESSION_NOT_READ']);

/**
 * Why a relay step came back `refused`: `APDU_REFUSED` the allow-list stopped it, `HOLD_EXPIRED` the verified window
 * (monotonic deadline) had closed, so the page re-holds instead of guessing. One list, shared by every relay event.
 */
export const RelayRefusalSchema = z.enum(['APDU_REFUSED', 'HOLD_EXPIRED']);

/** The bind a verified `blank` hold carries: the shell lifts one part 2 whose data bytes hash to `part2Sha256` under `challenge`. */
export interface TagHoldBind {
  challenge: string;
  part2Sha256: string;
}
/** `purpose` and `bind` are null when the hold has none. */
export type TagHoldVerdict =
  | {
      ok: true;
      lock: TagLock;
      expiresAt: number;
      purpose: 'rekey' | 'blank' | null;
      bind: TagHoldBind | null;
    }
  | { ok: false; code: TagHoldRefusal };

/**
 * The check shells run on a fetched hold (Java and Swift copy it with `test/vectors/tag-hold.json`): the hold
 * is the one asked for (`id`), the held tag's UID equals `uid` (case-insensitive), the hold's intent equals the
 * session's, and the window is open. The returned `expiresAt` is capped at five minutes from `nowMs`.
 * A program hold answers `lock: 'none'` whatever the server sent; any other lock on a program hold is refused
 * `HOLD_UNVERIFIED`. Order: id, intent, UID, program lock, window. The verdict also carries the hold's `purpose` and `bind`.
 */
export function verifyTagHold(
  hold: TagHold,
  want: { id: string; intent: 'write' | 'program'; uid: string },
  nowMs: number,
): TagHoldVerdict {
  if (hold.id !== want.id) return { ok: false, code: 'HOLD_UNVERIFIED' };
  if (hold.intent !== want.intent) return { ok: false, code: 'HOLD_INTENT_MISMATCH' };
  if (hold.uid.toUpperCase() !== want.uid.toUpperCase())
    return { ok: false, code: 'HOLD_UID_MISMATCH' };
  if (hold.intent === 'program' && hold.lock !== 'none')
    return { ok: false, code: 'HOLD_UNVERIFIED' };
  if (hold.expiresAt <= nowMs) return { ok: false, code: 'HOLD_EXPIRED' };
  return {
    ok: true,
    lock: hold.lock,
    expiresAt: Math.min(hold.expiresAt, nowMs + TAG_HOLD_MAX_WINDOW_MS),
    purpose: hold.purpose ?? null,
    bind:
      hold.challenge !== undefined && hold.part2Sha256 !== undefined
        ? { challenge: hold.challenge, part2Sha256: hold.part2Sha256 }
        : null,
  };
}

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
