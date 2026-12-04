import type { TagLock } from './nfc-tag-writes.ts';

/**
 * The Type 2 half of the `write` allow-list, as data plus matchers over bytes, for Basic tags (NTAG21x and
 * Ultralight). `reader-bridge.ts` adds it to the `read` list; Swift and Java copy the data and run the shared
 * vectors in `test/vectors/reader-allow-list.json`.
 *
 * What a page may write depends on the chip, so the NATIVE layer sends `GET_VERSION` (`60`) itself, maps the
 * answer with `type2ChipFromVersion` and passes the chip to the matcher. It never takes the chip from the
 * page's claim. A chip it cannot name is `unknown`, and then only the data area the capability container
 * declares (CC byte 2, `ccSize`) is writable.
 *
 * `write` = user pages, plus the chip's CFG0, CFG1, PWD and PACK pages with masks: CFG1 ACCESS needs PROT 0
 * and CFGLCK 0, AUTHLIM 0 (a bad-password counter would lock the tag out for good), CFG0 AUTH0 at least 4.
 * What a write may do depends on a `TagLock` level, never a boolean. `none`: user pages only. `password`: also
 * the chip's PWD, PACK, CFG0 (AUTH0 at least 4), CFG1 (ACCESS needs PROT 0, AUTHLIM 0 and CFGLCK 0, so bit
 * `0x40` stays clear) and `1B` PWD_AUTH. `permanent`: also the permanent steps: static lock bytes (page 2,
 * bytes 2 and 3), page 3 byte 3 = `0F`, the chip's dynamic lock page (bytes 0 to 2 only inside the chip's
 * `dynLock` mask, the rest are RFUI and must be 0, byte 3 `00`) and CFGLCK. The level is NEVER the page's word:
 * the page's `lock` flag is a request that can only narrow. The native layer fetches the hold from the server
 * as the scanner session (fetched natively), runs `verifyTagHold` and passes `effectiveLock(pageLock,
 * verdict.lock)`. On an `unknown` chip, any write above page `0x27` is refused whatever the tag's CC claims,
 * at every level. A `password` hold therefore cannot set lock bits or CFGLCK: that damage is irreversible.
 * Ultralight C has no password lock and its counter, AUTH0/AUTH1 and 3DES key pages (`29` to `2F`) are never
 * writable. Page 0, 1 and the UID are never writable.
 *
 * Page 3 is one-time programmable. The Ultralight chips ship with it all zero, and `format` is the one CC
 * (`E1 10 <format> 00`) that may be written to it without the `lock` flag. The native layer allows that frame
 * only while it has just read page 3 as `00 00 00 00`; NTAG21x ships formatted and has no `format`. The
 * matcher cannot see that read, so the planner (`planType2Format`) refuses unless it was given page 3 and it
 * is all zero, and the native layer checks it again before it forwards the frame.
 */
export interface Type2ChipRow {
  /** Last user memory page (first is 4). */
  userLast: number;
  /** Dynamic lock bytes page; absent on the MF0UL11, which has none. */
  lock?: number;
  /** Writable bits of dynamic lock bytes 0 to 2 (the others are RFUI); present with `lock`. */
  dynLock?: readonly [number, number, number];
  /** CC byte 2 to write on a factory-blank page 3: Ultralight only. */
  format?: number;
  /** Absent on Ultralight C: no password lock. */
  cfg?: { cfg0: number; cfg1: number; pwd: number; pack: number };
}

const ntag = (
  userLast: number,
  dynLock: readonly [number, number, number],
  format?: number,
): Type2ChipRow => ({
  userLast,
  lock: userLast + 1,
  dynLock,
  ...(format === undefined ? {} : { format }),
  cfg: { cfg0: userLast + 2, cfg1: userLast + 3, pwd: userLast + 4, pack: userLast + 5 },
});

export const TYPE2_CHIPS = {
  ntag213: ntag(0x27, [0xff, 0x0f, 0x3f]),
  ntag215: ntag(0x81, [0xff, 0x00, 0x0f]),
  ntag216: ntag(0xe1, [0xff, 0x3f, 0x7f]),
  mf0ul11: {
    userLast: 0x0f,
    format: 0x06,
    cfg: { cfg0: 0x10, cfg1: 0x11, pwd: 0x12, pack: 0x13 },
  },
  mf0ul21: ntag(0x23, [0xff, 0x03, 0x1f], 0x10),
  mf0ulc: { userLast: 0x27, lock: 0x28, dynLock: [0xff, 0xff, 0x00], format: 0x12 },
} as const satisfies Record<string, Type2ChipRow>;
/** A chip's row typed as `Type2ChipRow`, so optional fields can be read without a cast. */
export const type2Row = (chip: keyof typeof TYPE2_CHIPS): Type2ChipRow => TYPE2_CHIPS[chip];
export type Type2Chip = keyof typeof TYPE2_CHIPS | 'unknown';

/** What the native layer knows about the held tag: its chip, and CC byte 2 when it read the CC. */
export interface Type2Context {
  chip: Type2Chip;
  ccSize?: number;
}

/**
 * `GET_VERSION` answer (8 bytes, hex, no status word) to a chip. Ultralight C has no `GET_VERSION`: the
 * native layer names it from the failed `60` plus its 3DES probe, and passes `mf0ulc` itself.
 */
export function type2ChipFromVersion(hex: string): Type2Chip {
  const v = hex.toUpperCase();
  if (v.length !== 16 || !v.startsWith('0004') || !v.endsWith('03')) return 'unknown';
  const kind = v.slice(4, 8);
  const size = v.slice(12, 14);
  if (kind === '0402')
    return (
      ({ '0F': 'ntag213', '11': 'ntag215', '13': 'ntag216' } as const)[size as '0F'] ?? 'unknown'
    );
  if (kind === '0301')
    return ({ '0B': 'mf0ul11', '0E': 'mf0ul21' } as const)[size as '0B'] ?? 'unknown';
  return 'unknown';
}

/** Type 2 command byte to exact length of command plus arguments, for writes. */
export const TYPE2_WRITE_LEN = { 162: 6, 27: 5 } as const;

/** Last page an unknown chip may write without a confirmed size, whatever its CC claims. */
const UNKNOWN_USER_LAST = 0x27;

/** The level a shell applies: the verified hold's, or `none` when the page did not ask for a lock (a flag only narrows). */
export const effectiveLock = (pageLock: boolean, verdict: TagLock): TagLock =>
  pageLock ? verdict : 'none';

/** Whether `A2 page data` (data is 4 bytes) may write that page at that lock level. */
export function type2PageOk(
  ctx: Type2Context,
  page: number,
  data: number[],
  lock: TagLock = 'none',
): boolean {
  const pw = lock !== 'none';
  const perm = lock === 'permanent';
  const row: Type2ChipRow | undefined = ctx.chip === 'unknown' ? undefined : TYPE2_CHIPS[ctx.chip];
  const userLast = row
    ? row.userLast
    : ctx.ccSize === undefined
      ? 3
      : Math.min(UNKNOWN_USER_LAST, 3 + ctx.ccSize * 2);
  if (page >= 4 && page <= userLast) return true;
  if (!row) return false;
  const c: Type2ChipRow['cfg'] = row.cfg;
  if (page === row.lock) {
    const mask = row.dynLock;
    return (
      perm &&
      mask !== undefined &&
      (data[3] ?? 0) === 0 &&
      mask.every((m, i) => ((data[i] ?? 0) & ~m) === 0)
    );
  }
  if (page === 2) return perm && data.join() === '0,0,255,255';
  if (page === 3)
    return (
      (perm && data.join() === '0,0,0,15') ||
      (row.format !== undefined && data.join() === `225,16,${row.format},0`)
    );
  if (c && page === c.cfg0) return pw && (data[3] ?? 0) >= 4;
  if (c && page === c.cfg1) {
    const access = data[0] ?? 0;
    return pw && (access & 0x80) === 0 && (access & 0x07) === 0 && (perm || (access & 0x40) === 0);
  }
  return pw && c !== undefined && (page === c.pwd || page === c.pack);
}

/** One Type 2 write command (command byte first): `A2 page d0..d3` or `1B pwd0..pwd3`. */
export function type2WriteOk(cmd: number[], ctx: Type2Context, lock: TagLock = 'none'): boolean {
  const want = (TYPE2_WRITE_LEN as Record<number, number>)[cmd[0] ?? -1];
  if (want === undefined || cmd.length !== want) return false;
  if (cmd[0] === 0x1b) return lock !== 'none' && ctx.chip !== 'unknown' && ctx.chip !== 'mf0ulc';
  return type2PageOk(ctx, cmd[1] ?? -1, cmd.slice(2), lock);
}

/** `FF D6 00 page 04 d0..d3`: PC/SC update binary of one 4-byte page. */
export function pageUpdateOk(b: number[], ctx: Type2Context, lock: TagLock = 'none'): boolean {
  return (
    b.length === 9 &&
    b[2] === 0x00 &&
    b[4] === 0x04 &&
    type2PageOk(ctx, b[3] ?? -1, b.slice(5), lock)
  );
}

/** `3A start end` FAST_READ stays inside the 520-hex response limit: at most 64 pages. */
export const fastReadOk = (cmd: number[]): boolean =>
  cmd.length === 3 && (cmd[2] ?? 0) >= (cmd[1] ?? 0) && (cmd[2] ?? 0) - (cmd[1] ?? 0) <= 63;
