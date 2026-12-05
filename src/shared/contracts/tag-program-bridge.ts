import { z } from 'zod';
import { TimestampSchema } from './common.ts';
import { TagReadSchema } from './nfc-tag-read.ts';
import {
  HoldIdSchema,
  RelayRefusalSchema,
  TagHoldFailureSchema,
  TagLockSchema,
} from './nfc-tag-writes.ts';
import { TagRecordBytesSchema } from './tag-records.ts';

/**
 * The `tagProgram` bridge feature (wire v2, additive like `scanAck`): the app holds one tag session open and
 * relays APDUs from the page. `tagWrite` adds Type 2 command relay and NDEF writes for Basic tags; a `B`
 * record is a TNF unknown record with an empty type and the base64url body as payload (`tag-records.ts`). Both sides
 * list a feature in `features`; neither sends its messages otherwise.
 */
/**
 * On `tagSession` and `tagSessionHold`, `hold` is the page's claim: it is not a control. The shell fetches the
 * hold itself (`GET /scan/tags/writes/{id}/hold`, the scanner session from its cookie store, its pinned origin) and
 * applies `parseTagHold` and `verifyTagHold` (`nfc-tag-writes.ts`) before any write or program step; the hold id in
 * every op is a UUIDv7 (`HoldIdSchema`). A shell lists `TAG_HOLD_FEATURE` in `features`; the page sends `tagSessionHold` only then.
 * The shell takes the Type 2 level from `effectiveLock(page lock, verdict.lock)` (`reader-allow-write.ts`), the
 * chip from its own `GET_VERSION` (never the hold's `chip`), and enforces the window on a monotonic deadline. Residual risk
 * (G-1): the UID check binds a hold to a tag, not to the card; a magic card with a cloned UID passes it, which
 * needs a physical clone and only lets its holder write that clone. `frames`, `apdus` and `responses` can
 * carry a tag password, so shells never log them or put them in crash reports (`BRIDGE_NEVER_LOG`).
 * The hold is verified natively (G-1). A `blank` hold lifts the zero-key refusal for one server-named frame
 * (`blank-keying.md` §5). `tagSessionHold` may repeat the same hold on an upgraded session: each send makes the
 * shell fetch it again, which is how a `challenge` and `part2Sha256` set after the program start arrive.
 */
export const TAG_PROGRAM_FEATURE = 'tagProgram';
export const TAG_WRITE_FEATURE = 'tagWrite';
/** The shell can write a `B` record. The page sends `B` only when the shell lists this in `features`; an older shell gets the link alone. */
export const TAG_WRITE_RECORD_FEATURE = 'tagWriteRecord';

const Hex = z
  .string()
  .regex(/^(?:[0-9a-fA-F]{2})+$/)
  .max(520);
const Id = z.string().min(1).max(100);

export const TagSessionIntentSchema = z.enum(['read', 'write', 'program']);
export type TagSessionIntent = z.infer<typeof TagSessionIntentSchema>;

/** Why the app could not write NDEF to the held tag. */
export const TAG_WRITE_FAILURES = [
  'TAG_READ_ONLY',
  'TAG_TOO_SMALL',
  'TAG_LOST',
  'UNSUPPORTED',
  'HOLD_EXPIRED',
] as const;
export const TagWriteFailureSchema = z.enum(TAG_WRITE_FAILURES);

/** Web to app. */
export const TagProgramOpSchema = z.discriminatedUnion('op', [
  /**
   * Opens the sheet and holds the first tag, of any type, until `tagSessionEnd` or loss. `write` and
   * `program` need the server's hold id; `expiresAt` is the page's claim and is ignored once a hold is verified.
   * The shell fetches and verifies the hold after the tag is held and before the first write or program step,
   * then answers `tagSessionHold` (with the verified `lock` and capped `expiresAt`) or `tagHoldFailed`, both with
   * this session. Until then every write step is refused. `read` ignores both.
   */
  z
    .object({
      op: z.literal('tagSession'),
      id: Id,
      prompt: z.string().min(1).max(200),
      timeoutMs: z.number().int().positive().max(60_000),
      intent: TagSessionIntentSchema.default('read'),
      hold: HoldIdSchema.optional(),
      expiresAt: TimestampSchema.optional(),
      /** `write` only: a request that only narrows. The shell applies `effectiveLock(lock, verdict.lock)` (`reader-allow-write.ts`): the level the fetched hold allows, `none` when this is false. */
      lock: z.boolean().optional(),
    })
    .refine(
      (op) => op.intent === 'read' || (op.hold !== undefined && op.expiresAt !== undefined),
      'A write or program session needs a hold and an expiry.',
    ),
  /**
   * Upgrades the held `read` session `session` to `write` or `program`, once, without a second tap. The shell
   * fetches the hold, runs `verifyTagHold` against the held tag's UID and `intent`, then switches the
   * allow-list; `expiresAt` is capped at five minutes. `SESSION_NOT_READ` is for an unknown or ended session or one that is
   * `write`. The first hold id named in a tagProgram session (the start hold, else the first `tagSessionHold`, verified or not)
   * fixes it: a repeat of that id fetches it again; another id answers `HOLD_UNVERIFIED` and ends the session, so a read
   * session never upgrades to an arbitrary hold. A changed purpose or a changed or dropped bind answers the same.
   * Every refusal in a `read` or `program` session, the read stage of tag writes included, answers `tagHoldFailed` (or
   * the op's refusal), sends `tagLost` and ends the session; only `write` sessions keep their own behaviour. Any frame at or
   * after the hold's `expiresAt` answers `HOLD_EXPIRED` first. Answered by `tagSessionHold` or `tagHoldFailed`.
   */
  z.object({
    op: z.literal('tagSessionHold'),
    id: Id,
    session: Id,
    hold: HoldIdSchema,
    expiresAt: TimestampSchema,
    intent: z.enum(['write', 'program']),
  }),
  /** Sends `apdus` in order, stopping at the first status word outside 9100 and 9000. */
  z.object({ op: z.literal('apdu'), id: Id, session: Id, apdus: z.array(Hex).min(1).max(32) }),
  /** Type 2 native frames (`write` allow-list, `isType2FrameAllowed`), sent in order on the held tag. */
  z.object({
    op: z.literal('tagCommand'),
    id: Id,
    session: Id,
    frames: z.array(Hex).min(1).max(32),
  }),
  /** Types 3, 4 and 5: the platform NDEF API writes the records, then locks if asked. */
  z.object({
    op: z.literal('tagWrite'),
    id: Id,
    session: Id,
    ndef: z
      .array(
        z
          .strictObject({ type: z.enum(['U', 'T', 'B']), value: z.string().min(1).max(1024) })
          .refine(
            (r) => r.type !== 'B' || TagRecordBytesSchema.safeParse(r.value).success,
            'A B record is base64url of at most 200 characters.',
          ),
      )
      .min(1)
      .max(4),
    /** The page's `lock` flag is a request. `permanent` needs a verified hold whose `lock` is `permanent`: with a `password` or `none` hold the shell writes nothing and answers `tagWriteFailed` `UNSUPPORTED`. */
    lock: z.enum(['none', 'permanent']),
  }),
  z.object({
    op: z.literal('tagSessionEnd'),
    session: Id,
    /** Shown on the system sheet, as `alertMessage` on iOS. */
    message: z.string().max(200).optional(),
  }),
]);
export type TagProgramOp = z.infer<typeof TagProgramOpSchema>;

/** App to web. */
export const TagProgramEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('tagSession'), id: Id, session: Id, tag: TagReadSchema }),
  /** The session is now `intent`; `lock` and `expiresAt` are what the server's hold allowed (the cap applied). */
  z.object({
    event: z.literal('tagSessionHold'),
    id: Id,
    session: Id,
    intent: z.enum(['write', 'program']),
    lock: TagLockSchema,
    expiresAt: TimestampSchema,
  }),
  /** The hold was refused (`HOLD_UNVERIFIED` for another id, purpose or bind change). The session ends, `read` or `program`: `tagLost` follows. */
  z.object({
    event: z.literal('tagHoldFailed'),
    id: Id,
    session: Id,
    code: TagHoldFailureSchema,
  }),
  /** One response per APDU sent, as far as the run got. `refused` names an APDU the allow-list stopped. */
  z.object({
    event: z.literal('apdu'),
    id: Id,
    session: Id,
    responses: z.array(Hex).max(32),
    refused: RelayRefusalSchema.optional(),
  }),
  /** One response per frame sent, as far as the run got; `refused` names a frame the allow-list stopped. */
  z.object({
    event: z.literal('tagCommand'),
    id: Id,
    session: Id,
    responses: z.array(Hex).max(32),
    refused: RelayRefusalSchema.optional(),
  }),
  /** The records were written; `tag` is the read-back. */
  z.object({ event: z.literal('tagWritten'), id: Id, session: Id, tag: TagReadSchema }),
  z.object({
    event: z.literal('tagWriteFailed'),
    id: Id,
    session: Id,
    code: TagWriteFailureSchema,
  }),
  z.object({ event: z.literal('tagLost'), session: Id }),
]);
export type TagProgramEvent = z.infer<typeof TagProgramEventSchema>;
