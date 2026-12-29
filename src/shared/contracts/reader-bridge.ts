import { z } from 'zod';
import { TimestampSchema } from './common.ts';
import {
  HoldIdSchema,
  RelayRefusalSchema,
  TagHoldFailureSchema,
  type TagLock,
  TagLockSchema,
} from './nfc-tag-writes.ts';
import { keylessReadOk } from './reader-allow-key.ts';
import { type Type4Gate, type4WriteOk } from './reader-allow-type4.ts';
import { fastReadOk, pageUpdateOk, type Type2Chip, type2WriteOk } from './reader-allow-write.ts';
import { RecordReadFeaturesSchema } from './tag-record-capture.ts';

/**
 * The `nfcReaders` bridge feature (wire v2, additive like `tagProgram`): external NFC readers as reader
 * slots. Native code is transport, framing and the APDU allow-lists below; tag logic lives in the page.
 * Both sides list the feature in `features`; neither sends these messages otherwise.
 */
export const NFC_READERS_FEATURE = 'nfcReaders';
export const READER_HOLD_FEATURE = 'readerHold';
/** At most this many readers on one device. */
export const READERS_MAX = 4;
/** The app ends a card session this long after the last page message. */
export const READER_SESSION_MS = 10_000;
/** `write` and `program` arming are refused when `expiresAt` is further ahead than this, or already past. */
export const READER_PROGRAM_MAX_AHEAD_MS = 5 * 60_000;

const Hex = z
  .string()
  .regex(/^(?:[0-9a-fA-F]{2})+$/)
  .max(520);
const Id = z.string().min(1).max(100);
/** Text from a reader or its app that reaches admin pages and audit rows: printable ASCII only. */
export const ReaderText = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[\x20-\x7E]*$/);
/** `r-` plus 8 hex of SHA-256(install salt, serial). */
export const ReaderIdSchema = z.string().regex(/^r-[0-9a-f]{8}$/);

export const READER_ERROR_CODES = [
  'READER_NOT_FOUND',
  'READER_PERMISSION',
  'READER_BT_OFF',
  'READER_DISCONNECTED',
  'READER_NOT_PAIRED',
  'READER_AUTH_MODE',
  'READER_LOCKED',
  'READER_UNSUPPORTED',
  'READER_UNENCRYPTED',
  'READER_BUSY',
  'APDU_REFUSED',
  'CARD_LOST',
  'CARD_NO_STABLE_ID',
] as const;
export const ReaderErrorCodeSchema = z.enum(READER_ERROR_CODES);
export type ReaderErrorCode = z.infer<typeof ReaderErrorCodeSchema>;

export const ReaderModelSchema = z.enum(['acr1555u', 'acr1552u', 'ccid']);
export const ReaderTransportSchema = z.enum(['usb', 'bluetooth', 'web-bluetooth']);

/** One reader as the app reports it. Unknown fields are dropped, so an older page keeps parsing. */
export const ReaderPinnedBySchema = z.enum(['device', 'staffMenu']);
export const ReaderStateSchema = z.object({
  /** Opaque: `r-` plus 8 hex of SHA-256(install salt, serial) in the apps. Never a serial or a MAC. */
  id: ReaderIdSchema,
  model: ReaderModelSchema,
  transport: ReaderTransportSchema,
  recordReads: RecordReadFeaturesSchema.optional(),
  state: z.enum([
    'connecting',
    'ready',
    'card',
    'standby',
    'disconnected',
    'off',
    'needs-permission',
    'error',
  ]),
  /**
   * Armed for a `write` or `program` (at most one reader at a time, D12). Every ready reader reads, built-in
   * NFC included: readers are peers, and `readerCard` arrives for each. Default arm: the reader that last saw a tag.
   */
  active: z.boolean(),
  mode: z.enum(['app', 'keyboard', 'unknown']),
  pinned: z.boolean(),
  /** Who pinned it: the device (BLE pairing, any pin) or the PIN-gated kiosk staff menu. Kiosks read only from `staffMenu`. */
  pinnedBy: ReaderPinnedBySchema,
  /** Firmware allows `FF 00 00 00`. */
  passThrough: z.boolean(),
  /** Model plus the last 4 of the serial: the one serial fragment kept. */
  label: ReaderText(40).optional(),
  firmware: ReaderText(32).optional(),
  battery: z
    .strictObject({
      percent: z.number().int().min(0).max(100).nullable(),
      low: z.boolean(),
      charging: z.boolean().nullable(),
    })
    .optional(),
  code: ReaderErrorCodeSchema.optional(),
});
export type ReaderState = z.infer<typeof ReaderStateSchema>;

/** Web to app. */
export const ReaderOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('readerDiscover'),
    id: Id,
    transport: z.literal('bluetooth'),
    timeoutMs: z.number().int().positive().max(30_000),
  }),
  z.object({ op: z.literal('readerPair'), id: Id, handle: Id }),
  z.object({ op: z.literal('readerForget'), reader: Id }),
  z.object({
    op: z.literal('readerMode'),
    id: Id,
    reader: Id,
    mode: z.enum(['app', 'keyboard']),
  }),
  /**
   * Names the allow-list for a reader's next card sessions; `read` is the default. At most one reader is armed
   * `write` or `program`; arming another disarms it. Resets after every `hello`. With a card present (`session`
   * names it) the app fetches the hold (`GET /scan/tags/writes/{id}/hold`, scanner session), runs `parseTagHold`
   * and `verifyTagHold` against that UID, answers `readerHold` or `readerHoldFailed`. Without `session`: arm time
   * checks intent and `programArmWindowOk`, fetches once, keeps the capped window; card time re-runs `verifyTagHold`
   * (no refetch) and emits `readerHold{session}` or `readerHoldFailed{session}`. Ids are UUIDv7.
   */
  z.discriminatedUnion('intent', [
    z.object({ op: z.literal('readerArm'), reader: Id, intent: z.literal('read') }),
    z.object({
      op: z.literal('readerArm'),
      reader: Id,
      intent: z.literal('write'),
      /** The server's tag write id (`POST /scan/tags/writes`). The page's claim: the app fetches the real hold itself. */
      hold: HoldIdSchema,
      expiresAt: TimestampSchema,
      session: Id.optional(),
      /** A request that only narrows: the shell applies `effectiveLock(lock, verdict.lock)` (`reader-allow-write.ts`). */
      lock: z.boolean().optional(),
    }),
    z.object({
      op: z.literal('readerArm'),
      reader: Id,
      intent: z.literal('program'),
      /** The server's program hold id (`modules/nfc/program-hold.ts`). */
      hold: HoldIdSchema,
      expiresAt: TimestampSchema,
      session: Id.optional(),
    }),
  ]),
  z.object({
    op: z.literal('readerApdu'),
    id: Id,
    session: Id,
    apdus: z.array(Hex).min(1).max(32),
  }),
  /** Powers the card off; the next session waits for removal. */
  z.object({ op: z.literal('readerCardDone'), session: Id }),
]);
export type ReaderOp = z.infer<typeof ReaderOpSchema>;

/** App to web. */
export const ReaderEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('readers'), readers: z.array(ReaderStateSchema).max(READERS_MAX) }),
  /** iOS, per peripheral; `handle` is per scan and opaque. */
  z.object({
    event: z.literal('readerFound'),
    id: Id,
    handle: Id,
    name: ReaderText(100),
  }),
  z.object({ event: z.literal('readerPaired'), id: Id, reader: ReaderStateSchema }),
  /** Answers a discover, pair or mode op with `id`, or arrives unsolicited with `reader`. */
  z
    .object({
      event: z.literal('readerError'),
      id: Id.optional(),
      reader: Id.optional(),
      code: ReaderErrorCodeSchema,
    })
    .refine((e) => e.id !== undefined || e.reader !== undefined, 'Name the op or the reader.'),
  z.object({ event: z.literal('readerModeSet'), id: Id, reader: Id, ok: z.boolean() }),
  z.object({ event: z.literal('readerCard'), reader: Id, session: Id, atr: Hex }),
  z.object({ event: z.literal('readerCardGone'), reader: Id, session: Id }),
  /** An armed `write` or `program` hold verified. `session` is the present card it applied to, absent while waiting for the next card; `expiresAt` has the five-minute cap. */
  z.object({
    event: z.literal('readerHold'),
    reader: Id,
    intent: z.enum(['write', 'program']),
    session: Id.optional(),
    lock: TagLockSchema,
    expiresAt: TimestampSchema,
  }),
  /** The arm is dropped and the reader is back to `read`. `SESSION_NOT_READ`: the named card session is not a live, un-upgraded read session. */
  z.object({
    event: z.literal('readerHoldFailed'),
    reader: Id,
    session: Id.optional(),
    code: TagHoldFailureSchema,
  }),
  /** One response per APDU sent, as far as the run got. `refused` names an APDU the allow-list stopped. */
  z.object({
    event: z.literal('readerApdu'),
    id: Id,
    session: Id,
    responses: z.array(Hex).max(32),
    refused: RelayRefusalSchema.optional(),
    code: z.enum(['CARD_LOST', 'READER_DISCONNECTED']).optional(),
  }),
]);
export type ReaderEvent = z.infer<typeof ReaderEventSchema>;

/** The write or program hold window: not past, and no more than five minutes ahead. */
export const programArmWindowOk = (expiresAt: number, nowMs: number): boolean =>
  expiresAt > nowMs && expiresAt - nowMs <= READER_PROGRAM_MAX_AHEAD_MS;

/** NTAG 424 native commands the `program` list wraps (`90 xx 00 00`): the set `program-script.ts` sends. */
export const PROGRAM_NATIVE_INS = [0x71, 0xaf, 0x60, 0x64, 0xf5, 0x5f, 0xc4, 0x8d, 0x3c] as const;
/**
 * Native commands the `FF 00 00 00 Lc` pass-through may carry, with the exact Lc each takes (command byte
 * plus arguments): read (page), fast read (start, end), get version, read signature (address). `60` is
 * also MIFARE Classic key A auth with a longer body, so any other Lc is refused.
 */
export const PASS_THROUGH_LC = { 48: 2, 58: 3, 96: 1, 60: 2 } as const;
/** Bridge fields that carry a tag password or card data: shells never log them or put them in crash reports. */
export const BRIDGE_NEVER_LOG = ['frames', 'apdus', 'responses'] as const;
export const PASS_THROUGH_NATIVE = Object.keys(PASS_THROUGH_LC).map(Number);

export type ReaderIntent = 'read' | 'write' | 'program';

/** Transports a Secure tag may be programmed over (relay check, NX9a). `bluetooth` joins when gate G3 passes. Never `web-bluetooth` or keyboard. */
export const PROGRAM_TRANSPORTS = ['builtin', 'usb'] as const;
/** Transports a factory tag may be keyed over (`key` jobs). Never `bluetooth` before L-1 flips (`blank-keying.md` §5). */
export const KEY_TRANSPORTS = ['builtin', 'usb'] as const;
/** Transports a Basic tag may be written over. Web Bluetooth and keyboard stay read-only in v1. */
export const WRITE_TRANSPORTS = ['builtin', 'usb', 'bluetooth'] as const;
const TRANSPORTS = { write: WRITE_TRANSPORTS, program: PROGRAM_TRANSPORTS, key: KEY_TRANSPORTS };
export const transportAllows = (intent: ReaderIntent | 'key', transport: string): boolean =>
  intent === 'read' || TRANSPORTS[intent].some((t) => t === transport);

/** Raw Type 2 frames for the built-in `tagCommand` op: the `read` commands plus the `write` ones. */
export function isType2FrameAllowed(
  hex: string,
  ctx: { chip: Type2Chip; ccSize?: number } = { chip: 'unknown' },
  lock: TagLock = 'none',
): boolean {
  const b = toBytes(hex);
  if (!b) return false;
  if ((PASS_THROUGH_LC as Record<number, number>)[b[0] ?? -1] === b.length)
    return b[0] !== 0x3a || fastReadOk(b);
  return type2WriteOk(b, ctx, lock);
}
const toBytes = (hex: string): number[] | null =>
  /^(?:[0-9a-fA-F]{2})+$/.test(hex) && hex.length <= 520
    ? (hex.match(/../g) ?? []).map((b) => Number.parseInt(b, 16))
    : null;

/** `[Lc data] [Le]` after a 4-byte header: empty, Le only, or Lc plus data with an optional Le. */
function bodyWellFormed(b: number[]): boolean {
  const rest = b.length - 4;
  if (rest <= 1) return true;
  const lc = b[4] ?? 0;
  return rest === 1 + lc || rest === 2 + lc;
}

/**
 * What the native layer passes in besides the APDU: firmware pass-through, the Type 2 chip it identified itself
 * (`type2ChipFromVersion`), the CC data size, `lock`, and the Type 4 gate (`reader-allow-type4.ts`).
 */
export interface AllowOptions {
  passThrough: boolean;
  chip?: Type2Chip;
  ccSize?: number;
  lock?: TagLock;
  type4?: Type4Gate;
  /** The last native answer was `91AF` to GetVersion or its continuation, so `90 AF 00 00 00` is allowed under `read`. */
  versionPending?: boolean;
}
const ctxOf = (o: AllowOptions) => ({ chip: o.chip ?? 'unknown', ccSize: o.ccSize });

/**
 * The APDU allow-list as data plus one matcher; Java and Swift copy it with the shared vectors.
 * `read`: UID and ATS reads (`FF CA`), `FF B0` read binary, `FF 00 00 00` pass-through with a read
 * command (only when `passThrough`), ISO `00 A4` select and `00 B0` read binary. `program` adds the NTAG 424
 * native wraps; under a verified pre-hold (purpose `blank` or `rekey`, this UID, no challenge yet) the shell allows one
 * `90 71 00 00 02 00 00 00` (keyNo 00); for a `blank` hold only, `90 71` is counted per session: one before the lift, four in all after; `rekey` and purposeless holds have no count (`blank-keying.md` §0). `read` allows only the
 * keyless frames of `reader-allow-key.ts`. `write` adds Type 2 writes (`reader-allow-write.ts`) and Type 4 update binary (`reader-allow-type4.ts`). Escapes (`6B`), key loads, MIFARE auth, storage writes and every other `FF` are never relayed.
 */
export function isApduAllowed(hex: string, intent: ReaderIntent, options: AllowOptions): boolean {
  const b = toBytes(hex);
  if (!b || b.length < 4) return false;
  const [cla, ins, p1, p2] = b as [number, number, number, number];
  if (cla === 0xff) {
    if (ins === 0xca)
      return b.length === 5 && p2 === 0x00 && b[4] === 0x00 && (p1 === 0x00 || p1 === 0x01);
    if (ins === 0xb0) return b.length === 5 && p1 === 0x00;
    if (ins === 0x00 && p1 === 0x00 && p2 === 0x00 && options.passThrough) {
      const want = (PASS_THROUGH_LC as Record<number, number>)[b[5] ?? -1];
      if (want !== undefined && b[4] === want && b.length === 5 + want)
        return b[5] !== 0x3a || fastReadOk(b.slice(5));
      return (
        intent === 'write' &&
        b[4] === b.length - 5 &&
        type2WriteOk(b.slice(5), ctxOf(options), options.lock)
      );
    }
    return intent === 'write' && ins === 0xd6 && pageUpdateOk(b, ctxOf(options), options.lock);
  }
  if (cla === 0x00) {
    if (intent === 'write' && ins === 0xd6)
      return options.type4 !== undefined && type4WriteOk(options.type4, b);
    return (ins === 0xa4 || ins === 0xb0) && bodyWellFormed(b);
  }
  if (intent === 'read' && cla === 0x90) return keylessReadOk(hex, options.versionPending ?? false);
  if (intent === 'program' && cla === 0x90 && p1 === 0x00 && p2 === 0x00)
    return (PROGRAM_NATIVE_INS as readonly number[]).includes(ins) && bodyWellFormed(b);
  return false;
}

export {
  isWebBluetoothEscapeAllowed,
  WEB_BLUETOOTH_CCID_MESSAGES,
  WEB_BLUETOOTH_ESCAPES,
} from './reader-allow-webbt.ts';
