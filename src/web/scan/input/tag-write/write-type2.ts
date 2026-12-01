import { TYPE2_CHIPS, type Type2Chip } from '../../../../shared/contracts/reader-allow-write.ts';
import { buildNdefForChip, type KnownType2Chip, type NdefRecord } from './ndef.ts';

/**
 * Basic tag writer for NFC Forum Type 2 (NTAG21x, Ultralight). Pure: it plans frames, the flow driver sends
 * them. Frames are hex Type 2 commands (`A2 page d0..d3` writes, `30 page` reads) and every one of them passes
 * `isType2FrameAllowed` for the chip. The NDEF TLV starts at page 4; the capability container (page 3) is never
 * written: the allow-list refuses it outside a permanent lock, so the tag must already carry a valid CC.
 */

export type PlanRefusal = 'UNKNOWN_CHIP' | 'NOT_FORMATTED' | 'TOO_LARGE';

/** Pages to read back after a write: each `frame` returns 16 bytes from `start`; `expect` is page to 8 hex. */
export interface ReadBackPlan {
  reads: { frame: string; start: number }[];
  expect: Record<number, string>;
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

/** Read windows of four pages that cover `first` to `last`; the final window slides back inside the range. */
export function readBackPlan(first: number, expect: Record<number, string>): ReadBackPlan {
  const pages = Object.keys(expect).map(Number);
  const last = Math.max(...pages);
  const starts: number[] = [];
  for (let s = first; s <= last; s += 4) starts.push(Math.max(first, Math.min(s, last - 3)));
  const unique = [...new Set(starts)];
  return { reads: unique.map((start) => ({ frame: readFrame(start), start })), expect };
}

/**
 * Plans the NDEF write: data pages after the first first, page 4 (which carries the TLV header) last, so an
 * interrupted write never leaves a header over half a message. `cc` is page 3 as read from the tag.
 */
export function planType2Write(input: {
  chip: Type2Chip;
  cc: number[];
  records: NdefRecord[];
}): Type2WriteResult {
  const chip = knownChip(input.chip);
  if (!chip) return { ok: false, reason: 'UNKNOWN_CHIP' };
  const [magic, , size] = input.cc;
  if (input.cc.length !== 4 || magic !== 0xe1 || !size)
    return { ok: false, reason: 'NOT_FORMATTED' };
  const built = buildNdefForChip(chip, input.records, size * 8);
  if (!built.ok) return { ok: false, reason: 'TOO_LARGE', need: built.need, have: built.have };
  const padded = [...built.bytes];
  while (padded.length % 4 !== 0) padded.push(0);
  const data = new Map<number, number[]>();
  for (let i = 0; i < padded.length; i += 4) data.set(4 + i / 4, padded.slice(i, i + 4));
  const pages = [...data.keys()];
  const order = [...pages.slice(1), 4];
  return {
    ok: true,
    plan: {
      chip,
      pages: order,
      frames: order.map((p) => writeFrame(p, data.get(p) ?? [])),
      readBack: readBackPlan(4, Object.fromEntries(pages.map((p) => [p, hex(data.get(p) ?? [])]))),
    },
  };
}

/** The first (lowest) page whose read-back differs from what was written; `null` when all match. */
export function compareReadBack(plan: ReadBackPlan, responses: string[]): number | null {
  let bad: number | null = null;
  plan.reads.forEach((r, i) => {
    const got = (responses[i] ?? '').toUpperCase();
    for (const [k, want] of Object.entries(plan.expect)) {
      const page = Number(k);
      if (page < r.start || page > r.start + 3) continue;
      const at = (page - r.start) * 8;
      if (got.length !== 32 || got.slice(at, at + 8) !== want)
        bad = bad === null ? page : Math.min(bad, page);
    }
  });
  return bad;
}
