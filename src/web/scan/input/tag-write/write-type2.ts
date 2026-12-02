import {
  TYPE2_CHIPS,
  type Type2Chip,
  type2Row,
} from '../../../../shared/contracts/reader-allow-write.ts';
import { buildNdefForChip, type KnownType2Chip, type NdefRecord } from './ndef.ts';

/**
 * Basic tag writer for NFC Forum Type 2 (NTAG21x, Ultralight). Pure: it plans frames, the flow driver sends
 * them. Frames are hex Type 2 commands (`A2 page d0..d3` writes, `30 page` reads) and every one of them passes
 * `isType2FrameAllowed` for the chip. The NDEF TLV starts at page 4. The capability container (page 3) is written
 * only to format a factory-blank Ultralight (`planType2Format`), once; NTAG21x ships with a CC.
 */

export type PlanRefusal =
  | 'UNKNOWN_CHIP'
  | 'NOT_FORMATTED'
  | 'NEEDS_FORMAT'
  | 'READ_ONLY'
  | 'TOO_LARGE';

/**
 * Pages to read back after a write: each `frame` returns 16 bytes from `start`; `expect` is page to 8 hex.
 * `mask` (page to 8 hex) limits the compare to the bytes it sets; a page without one compares whole.
 */
export interface ReadBackPlan {
  reads: { frame: string; start: number }[];
  expect: Record<number, string>;
  mask?: Record<number, string>;
}

export interface Type2WritePlan {
  chip: KnownType2Chip;
  /** Page numbers in write order, one per frame. */
  pages: number[];
  frames: string[];
  readBack: ReadBackPlan;
}

export type Type2WriteResult =
  | { ok: true; plan: Type2WritePlan }
  | { ok: false; reason: PlanRefusal; need?: number; have?: number };

export const hex = (bytes: number[]): string =>
  bytes
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

export const writeFrame = (page: number, data: number[]): string => `A2${hex([page, ...data])}`;
export const readFrame = (page: number): string => `30${hex([page])}`;

/** The chip row for a chip name from the bridge, or `undefined` when the table does not know it. */
export const knownChip = (chip: Type2Chip): KnownType2Chip | undefined =>
  chip !== 'unknown' && Object.hasOwn(TYPE2_CHIPS, chip) ? chip : undefined;

/**
 * Read windows of four pages that cover the `expect` pages; none starts before `first`. The last window
 * slides back so it ends on the last expected page and never runs past the end of memory.
 */
export function readBackPlan(
  first: number,
  expect: Record<number, string>,
  mask?: Record<number, string>,
): ReadBackPlan {
  const pages = Object.keys(expect)
    .map(Number)
    .sort((a, b) => a - b);
  const last = pages[pages.length - 1];
  const starts: number[] = [];
  let covered = -1;
  for (const p of pages) {
    if (p <= covered || last === undefined) continue;
    const start = Math.max(first, Math.min(p, last - 3));
    starts.push(start);
    covered = start + 3;
  }
  return {
    reads: starts.map((start) => ({ frame: readFrame(start), start })),
    expect,
    ...(mask ? { mask } : {}),
  };
}

/** `03 00 FE 00`: an empty NDEF TLV and its terminator. */
const EMPTY_TLV = [0x03, 0x00, 0xfe, 0x00];

/**
 * Plans the NDEF write: an empty TLV on page 4 first, so a reused tag never shows its old header over
 * half-new data, then pages 5 on, then the real page 4 (the TLV header) last. `cc` is page 3 as read.
 * `locks` are the static lock bytes (page 2, bytes 2 and 3) and the dynamic lock bytes as read: a tag with
 * any set, or a CC that is not version 1 read/write, is `READ_ONLY`. An all-zero CC on an Ultralight is
 * `NEEDS_FORMAT`: run `planType2Format` and plan again from the page 3 read after it. NTAG213 ships a Lock
 * Control TLV on pages 4 and 5; the message overwrites it, which is harmless (readers assume that default).
 */
export function planType2Write(input: {
  chip: Type2Chip;
  cc: number[];
  records: NdefRecord[];
  locks?: number[];
}): Type2WriteResult {
  const chip = knownChip(input.chip);
  if (!chip) return { ok: false, reason: 'UNKNOWN_CHIP' };
  const [magic, version, size, access] = input.cc;
  if (input.cc.length === 4 && input.cc.every((b) => b === 0))
    return {
      ok: false,
      reason: type2Row(chip).format === undefined ? 'NOT_FORMATTED' : 'NEEDS_FORMAT',
    };
  if (input.cc.length !== 4 || magic !== 0xe1 || !size)
    return { ok: false, reason: 'NOT_FORMATTED' };
  if (
    (version ?? 0) >> 4 !== 1 ||
    ((access ?? 0) & 0x0f) !== 0 ||
    input.locks?.some((b) => b !== 0)
  )
    return { ok: false, reason: 'READ_ONLY' };
  const built = buildNdefForChip(chip, input.records, size * 8);
  if (!built.ok) return { ok: false, reason: 'TOO_LARGE', need: built.need, have: built.have };
  const padded = [...built.bytes];
  while (padded.length % 4 !== 0) padded.push(0);
  const data = new Map<number, number[]>();
  for (let i = 0; i < padded.length; i += 4) data.set(4 + i / 4, padded.slice(i, i + 4));
  const pages = [...data.keys()];
  const order = [4, ...pages.slice(1), 4];
  return {
    ok: true,
    plan: {
      chip,
      pages: order,
      frames: order.map((p, i) => writeFrame(p, i === 0 ? EMPTY_TLV : (data.get(p) ?? []))),
      readBack: readBackPlan(4, Object.fromEntries(pages.map((p) => [p, hex(data.get(p) ?? [])]))),
    },
  };
}

export type FormatResult =
  | { ok: true; plan: { frame: string; readBack: ReadBackPlan } }
  | { ok: false; reason: 'UNKNOWN_CHIP' | 'NOT_BLANK' | 'NO_FORMAT' };

/**
 * One-time format of a factory-blank Ultralight: `E1 10 <size> 00` to page 3, only when page 3 reads
 * `00 00 00 00` (it is OTP: writes are ORed in and never cleared). Read page 3 back before any data write.
 */
export function planType2Format(input: { chip: Type2Chip; cc: number[] }): FormatResult {
  const chip = knownChip(input.chip);
  if (!chip) return { ok: false, reason: 'UNKNOWN_CHIP' };
  const size = type2Row(chip).format;
  if (size === undefined) return { ok: false, reason: 'NO_FORMAT' };
  if (input.cc.length !== 4 || input.cc.some((b) => b !== 0))
    return { ok: false, reason: 'NOT_BLANK' };
  const cc = [0xe1, 0x10, size, 0];
  return {
    ok: true,
    plan: { frame: writeFrame(3, cc), readBack: readBackPlan(0, { 3: hex(cc) }) },
  };
}

/**
 * The first (lowest) page whose read-back differs from what was written; `null` when all match. A page no
 * read window covers counts as a difference.
 */
export function compareReadBack(plan: ReadBackPlan, responses: string[]): number | null {
  let bad: number | null = null;
  for (const [k, want] of Object.entries(plan.expect)) {
    const page = Number(k);
    const i = plan.reads.findIndex((r) => page >= r.start && page <= r.start + 3);
    const r = plan.reads[i];
    const got = (responses[i] ?? '').toUpperCase();
    let ok = false;
    if (r && got.length === 32) {
      const at = (page - r.start) * 8;
      const mask = plan.mask?.[page] ?? 'FFFFFFFF';
      ok = [0, 2, 4, 6].every((o) => {
        const m = Number.parseInt(mask.slice(o, o + 2), 16);
        return (
          (Number.parseInt(got.slice(at + o, at + o + 2), 16) & m) ===
          (Number.parseInt(want.slice(o, o + 2), 16) & m)
        );
      });
    }
    if (!ok) bad = bad === null ? page : Math.min(bad, page);
  }
  return bad;
}

/**
 * Sends frames in order and stops at the first that fails: `send` returns the tag's answer as hex, or `null`
 * on a NAK or lost tag. A write must answer `0A`. `answers` maps a frame index to the answer another frame
 * must give (a `1B` PWD_AUTH returns PACK; a `30` READ must start with the bytes given). No frame after the
 * failed one is attempted.
 */
export async function runFrames(
  frames: string[],
  send: (frame: string) => Promise<string | null>,
  answers: Record<number, string> = {},
): Promise<{ ok: true } | { ok: false; failedAt: number }> {
  for (const [i, frame] of frames.entries()) {
    const got = await send(frame);
    if (got === null) return { ok: false, failedAt: i };
    const up = got.toUpperCase();
    // A write succeeds only on the ACK; any other answer, a NAK nibble included, stops the run.
    const want = frame.startsWith('A2') ? '0A' : answers[i]?.toUpperCase();
    // A READ answers 16 bytes and `answers` gives the leading bytes it must have; any other answer is exact.
    const ok = want === undefined || (frame.startsWith('30') ? up.startsWith(want) : up === want);
    if (!ok) return { ok: false, failedAt: i };
  }
  return { ok: true };
}
