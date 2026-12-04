import type { TagLock } from '../../../../shared/contracts/nfc-tag-writes.ts';
import { type Type2Chip, type2Row } from '../../../../shared/contracts/reader-allow-write.ts';
import {
  hex,
  knownChip,
  type ReadBackPlan,
  readBackPlan,
  readFrame,
  writeFrame,
} from './write-type2.ts';

/**
 * Lock plans for a Basic Type 2 tag, run after the data pages are written and read back.
 * `password` is reversible write-protect: PWD and PACK first, then a PWD_AUTH that must answer PACK (so the
 * stored PWD is proven before anything depends on it), then ACCESS (PROT 0, CFGLCK 0, AUTHLIM 0, so bad
 * attempts never lock the tag out), then AUTH0 = page 4 last, so a failed write cannot leave the tag
 * protected under a password nobody has. `permanent` sets lock bits and is refused unless the caller passes
 * `permanentAllowed` (the server grants it to Managers only). Both plans need the `lock` flag of the allow-list
 * (`lockFlag`, meaning a verified hold): the native layer refuses PWD, PACK, config pages and `1B` without it.
 * Permanent order: CC read-only (page 3) first, because the static lock bit locks page 3 at once on EV1, then
 * the dynamic lock page (only the bits the chip defines; RFUI stays 0), then page 2, then CFGLCK last.
 * CFG0 and CFG1 are read-modify-write: the caller passes both pages as read, so bits this code does not own
 * (mirror, counter, VCTID) are kept.
 */

export type LockRefusal =
  | 'UNKNOWN_CHIP'
  | 'NO_PASSWORD'
  | 'PASSWORD_REQUIRED'
  | 'CONFIG_REQUIRED'
  | 'CONFIG_LOCKED'
  | 'ALREADY_PROTECTED'
  | 'NOT_FORMATTED'
  | 'NO_LOCK_MASK'
  | 'PERMANENT_NOT_ALLOWED';

export interface Type2LockPlan {
  /** Page numbers in write order, one per frame; `-1` for the PWD_AUTH frame. */
  pages: number[];
  frames: string[];
  /** Frame index to the answer it must give: the `1B` PWD_AUTH answers PACK. */
  answers: Record<number, string>;
  /** True when the frames only pass the allow-list with its `lock` flag set. */
  lockFlag: boolean;
  /** Pages to read back after the frames; PWD and PACK read as zero and are not checked. */
  readBack: ReadBackPlan | null;
}

export type Type2LockResult =
  | { ok: true; plan: Type2LockPlan }
  | { ok: false; reason: LockRefusal };

export interface Type2LockInput {
  chip: Type2Chip;
  lock: TagLock;
  /** The server's grant of the permanent lock for this write. */
  permanentAllowed?: boolean;
  /** `password` only: 4-byte PWD and 2-byte PACK as hex, from `TagWriteStarted.password`. */
  password?: { pwd: string; pack: string };
  /** CFG0 and CFG1 as read from the tag, for chips that have them. */
  cfg?: { cfg0: number[]; cfg1: number[] };
  /** `permanent` only: page 3 as read; it must hold a valid CC. */
  cc?: number[];
  /** Ultralight C `permanent` only: page 2Ah (AUTH0 in byte 0) as read. */
  auth0?: number[];
  /**
   * The caller already authenticated with the tag's current password (`1B`). Without it, a tag whose AUTH0
   * covers the pages the plan writes is refused as `ALREADY_PROTECTED`, for `password` and `permanent`.
   */
  authenticated?: boolean;
}

const AUTH0_FIRST_PAGE = 4;
/**
 * ACCESS bits this plan owns: PROT 0x80, CFGLCK 0x40, AUTHLIM 0x07. AUTHLIM stays 0 (unlimited tries) on
 * every tag in v1: a non-zero limit would let any phone burn the counter and block writes for good.
 */
const ACCESS_KEEP = 0x38;
const CFGLCK = 0x40;
/** Dynamic lock byte 3 always reads `BD`. */
const DYN_LOCK_BYTE3 = 0xbd;

const bytesOf = (h: string): number[] => (h.match(/../g) ?? []).map((b) => Number.parseInt(b, 16));
/** A frame that is not a page write, placed before step `before`; `answer` is what it must give. */
interface Extra {
  before: number;
  frame: string;
  answer: string;
}
const done = (
  steps: [number, number[]][],
  lockFlag: boolean,
  readBack: ReadBackPlan | null,
  extras: Extra[] = [],
): Type2LockResult => {
  const frames: string[] = [];
  const pages: number[] = [];
  const answers: Record<number, string> = {};
  for (const [i, [p, d]] of steps.entries()) {
    for (const e of extras.filter((x) => x.before === i)) {
      answers[frames.length] = e.answer;
      frames.push(e.frame);
      pages.push(-1);
    }
    frames.push(writeFrame(p, d));
    pages.push(p);
  }
  return { ok: true, plan: { pages, frames, answers, lockFlag, readBack } };
};

export function planType2Lock(input: Type2LockInput): Type2LockResult {
  const chip = knownChip(input.chip);
  if (!chip) return { ok: false, reason: 'UNKNOWN_CHIP' };
  if (input.lock === 'none') return done([], false, null);
  const row = type2Row(chip);
  const cfg = row.cfg;
  if (input.lock === 'password') {
    if (!cfg) return { ok: false, reason: 'NO_PASSWORD' };
    const pw = input.password;
    if (!pw || !/^[0-9a-fA-F]{8}$/.test(pw.pwd) || !/^[0-9a-fA-F]{4}$/.test(pw.pack))
      return { ok: false, reason: 'PASSWORD_REQUIRED' };
    if (input.cfg?.cfg0.length !== 4 || input.cfg.cfg1.length !== 4)
      return { ok: false, reason: 'CONFIG_REQUIRED' };
    if (((input.cfg.cfg1[0] ?? 0) & CFGLCK) !== 0) return { ok: false, reason: 'CONFIG_LOCKED' };
    const protectedNow = (input.cfg.cfg0[3] ?? 0xff) <= cfg.pack;
    if (protectedNow && !input.authenticated) return { ok: false, reason: 'ALREADY_PROTECTED' };
    const cfg1 = [(input.cfg.cfg1[0] ?? 0) & ACCESS_KEEP, ...input.cfg.cfg1.slice(1)];
    const cfg0 = [...input.cfg.cfg0.slice(0, 3), AUTH0_FIRST_PAGE];
    const open = [...input.cfg.cfg0.slice(0, 3), 0xff];
    const auth = { frame: `1B${pw.pwd.toUpperCase()}`, answer: pw.pack.toUpperCase() };
    const steps: [number, number[]][] = [
      [cfg.pwd, bytesOf(pw.pwd)],
      [cfg.pack, [...bytesOf(pw.pack), 0, 0]],
      [cfg.cfg1, cfg1],
      [cfg.cfg0, cfg0],
    ];
    // Re-keying: protection comes off (AUTH0 FF, read back) before PWD changes, so a failure anywhere leaves
    // the tag open or protected under a password that the `1B` step proved.
    if (protectedNow) steps.unshift([cfg.cfg0, open]);
    const first = protectedNow ? 1 : 0;
    return done(
      steps,
      true,
      readBackPlan(cfg.cfg0, { [cfg.cfg0]: hex(cfg0), [cfg.cfg1]: hex(cfg1) }),
      [
        { before: first + 2, ...auth },
        ...(protectedNow ? [{ before: 1, frame: readFrame(cfg.cfg0), answer: hex(open) }] : []),
      ],
    );
  }
  if (!input.permanentAllowed) return { ok: false, reason: 'PERMANENT_NOT_ALLOWED' };
  const cc = input.cc;
  if (cc?.length !== 4 || cc[0] !== 0xe1 || (cc[1] ?? 0) >> 4 !== 1)
    return { ok: false, reason: 'NOT_FORMATTED' };
  if (row.lock !== undefined && !row.dynLock) return { ok: false, reason: 'NO_LOCK_MASK' };
  if (cfg) {
    if (input.cfg?.cfg0.length !== 4 || input.cfg.cfg1.length !== 4)
      return { ok: false, reason: 'CONFIG_REQUIRED' };
    if (((input.cfg.cfg1[0] ?? 0) & CFGLCK) !== 0) return { ok: false, reason: 'CONFIG_LOCKED' };
    // AUTH0 at or below the CFG1 page protects every page this plan writes after page 3.
    if ((input.cfg.cfg0[3] ?? 0xff) <= cfg.cfg1 && !input.authenticated)
      return { ok: false, reason: 'ALREADY_PROTECTED' };
  } else if (row.lock !== undefined) {
    // Ultralight C: AUTH0 (page 2Ah, byte 0) covers pages from it up, the dynamic lock page included.
    if (input.auth0?.length !== 4) return { ok: false, reason: 'CONFIG_REQUIRED' };
    if ((input.auth0[0] ?? 0x30) <= row.lock && !input.authenticated)
      return { ok: false, reason: 'ALREADY_PROTECTED' };
  }
  const cc3 = [cc[0], cc[1] ?? 0, cc[2] ?? 0, (cc[3] ?? 0) | 0x0f];
  const steps: [number, number[]][] = [[3, [0, 0, 0, 0x0f]]];
  const expect: Record<number, string> = { 3: hex(cc3) };
  const mask: Record<number, string> = { 2: '0000FFFF' };
  expect[2] = '0000FFFF';
  if (row.lock !== undefined && row.dynLock) {
    const dyn = [...row.dynLock, 0];
    steps.push([row.lock, dyn]);
    const ulc = !cfg;
    // Ultralight C documents only lock bytes 0 and 1 on its lock page, so only those are compared.
    expect[row.lock] = hex([...row.dynLock, ulc ? 0 : DYN_LOCK_BYTE3]);
    mask[row.lock] = ulc ? 'FFFF0000' : 'FFFFFFFF';
  }
  steps.push([2, [0, 0, 0xff, 0xff]]);
  if (cfg && input.cfg) {
    const cfg1 = [((input.cfg.cfg1[0] ?? 0) & ACCESS_KEEP) | CFGLCK, ...input.cfg.cfg1.slice(1)];
    steps.push([cfg.cfg1, cfg1]);
    expect[cfg.cfg1] = hex(cfg1);
  }
  return done(steps, true, readBackPlan(0, expect, mask));
}
