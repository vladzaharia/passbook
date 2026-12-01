import type { TagLock } from '../../../../shared/contracts/nfc-tag-writes.ts';
import { TYPE2_CHIPS, type Type2Chip } from '../../../../shared/contracts/reader-allow-write.ts';
import { hex, knownChip, type ReadBackPlan, readBackPlan, writeFrame } from './write-type2.ts';

/**
 * Lock plans for a Basic Type 2 tag, run after the data pages are written and read back.
 * `password` is reversible write-protect: PWD and PACK first, then ACCESS (PROT 0, CFGLCK 0, AUTHLIM 0, so bad
 * attempts never lock the tag out), then AUTH0 = page 4 last, so a failed write cannot leave the tag
 * protected under a password nobody has. `permanent` sets lock bits and is refused unless the caller passes
 * `permanentAllowed` (the server grants it to Managers only); its frames need the `lock` flag of the allow-list.
 * CFG0 and CFG1 are read-modify-write: the caller passes both pages as read, so bits this code does not own
 * (mirror, counter, VCTID) are kept.
 */

export type LockRefusal =
  | 'UNKNOWN_CHIP'
  | 'NO_PASSWORD'
  | 'PASSWORD_REQUIRED'
  | 'CONFIG_REQUIRED'
  | 'PERMANENT_NOT_ALLOWED';

export interface Type2LockPlan {
  /** Page numbers in write order, one per frame. */
  pages: number[];
  frames: string[];
  /** True when the frames only pass the allow-list with its `lock` flag set. */
  lockFlag: boolean;
  /** Config pages to read back after the frames; PWD and PACK read as zero and are not checked. */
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
}

const AUTH0_FIRST_PAGE = 4;
/** ACCESS bits this plan owns: PROT 0x80, CFGLCK 0x40, AUTHLIM 0x07. */
const ACCESS_KEEP = 0x38;
const CFGLCK = 0x40;

const bytesOf = (h: string): number[] => (h.match(/../g) ?? []).map((b) => Number.parseInt(b, 16));
const done = (
  steps: [number, number[]][],
  lockFlag: boolean,
  readBack: ReadBackPlan | null,
): Type2LockResult => ({
  ok: true,
  plan: {
    pages: steps.map(([p]) => p),
    frames: steps.map(([p, d]) => writeFrame(p, d)),
    lockFlag,
    readBack,
  },
});

export function planType2Lock(input: Type2LockInput): Type2LockResult {
  const chip = knownChip(input.chip);
  if (!chip) return { ok: false, reason: 'UNKNOWN_CHIP' };
  if (input.lock === 'none') return done([], false, null);
  const row = TYPE2_CHIPS[chip] as {
    lock?: number;
    cfg?: { cfg0: number; cfg1: number; pwd: number; pack: number };
  };
  const cfg = row.cfg;
  if (input.lock === 'password') {
    if (!cfg) return { ok: false, reason: 'NO_PASSWORD' };
    const pw = input.password;
    if (!pw || !/^[0-9a-fA-F]{8}$/.test(pw.pwd) || !/^[0-9a-fA-F]{4}$/.test(pw.pack))
      return { ok: false, reason: 'PASSWORD_REQUIRED' };
    if (input.cfg?.cfg0.length !== 4 || input.cfg.cfg1.length !== 4)
      return { ok: false, reason: 'CONFIG_REQUIRED' };
    const cfg1 = [(input.cfg.cfg1[0] ?? 0) & ACCESS_KEEP, ...input.cfg.cfg1.slice(1)];
    const cfg0 = [...input.cfg.cfg0.slice(0, 3), AUTH0_FIRST_PAGE];
    return done(
      [
        [cfg.pwd, bytesOf(pw.pwd)],
        [cfg.pack, [...bytesOf(pw.pack), 0, 0]],
        [cfg.cfg1, cfg1],
        [cfg.cfg0, cfg0],
      ],
      false,
      readBackPlan(cfg.cfg0, { [cfg.cfg0]: hex(cfg0), [cfg.cfg1]: hex(cfg1) }),
    );
  }
  if (!input.permanentAllowed) return { ok: false, reason: 'PERMANENT_NOT_ALLOWED' };
  const steps: [number, number[]][] = [];
  if (row.lock !== undefined) steps.push([row.lock, [0xff, 0xff, cfg ? 0xff : 0, 0]]);
  steps.push([2, [0, 0, 0xff, 0xff]], [3, [0, 0, 0, 0x0f]]);
  if (!cfg) return done(steps, true, null);
  if (input.cfg?.cfg1.length !== 4) return { ok: false, reason: 'CONFIG_REQUIRED' };
  const cfg1 = [((input.cfg.cfg1[0] ?? 0) & ACCESS_KEEP) | CFGLCK, ...input.cfg.cfg1.slice(1)];
  steps.push([cfg.cfg1, cfg1]);
  return done(steps, true, readBackPlan(cfg.cfg0, { [cfg.cfg1]: hex(cfg1) }));
}
