import { canonicalTagUid } from './nfc-tag-read.ts';
import { type TagLock, TagLockSchema } from './nfc-tag-writes.ts';
import { type Type4Gate, type4GateNew, type4Observe, type4Probe } from './reader-allow-type4.ts';
import { effectiveLock, type Type2Chip, type2ChipFromVersion } from './reader-allow-write.ts';
import { isApduAllowed, isType2FrameAllowed, type ReaderIntent } from './reader-bridge.ts';

/** `test/vectors/reader-allow-list.json`: the answers Swift, Java and this matcher must all give. */
export interface ReaderVectors {
  note?: string;
  apdu: {
    intent: ReaderIntent;
    apdu: string;
    allowed: boolean;
    passThrough?: boolean;
    chip?: Type2Chip;
    ccSize?: number;
    lock?: TagLock;
    versionPending?: boolean;
  }[];
  frames: { frame: string; chip: Type2Chip; allowed: boolean; lock?: TagLock }[];
  chips: [string, Type2Chip][];
  /** [page asked for a lock, hold verdict, level the shell applies] */
  effective: [boolean, TagLock, TagLock][];
  uids: [string, 'msb' | 'lsb', string, string][];
  type4: {
    name: string;
    steps: ({ probe: string } | { apdu: string; resp: string; allowed: boolean })[];
  }[];
  /** `read` sequences that derive `versionPending`; older copies of the file have none. */
  versionSeq?: {
    name: string;
    note?: string;
    steps: { apdu: string; resp: string; allowed: boolean }[];
  }[];
}

/** Every vector the TypeScript matcher disagrees with, as one line each. */
export function readerVectorMismatches(v: ReaderVectors): string[] {
  const bad: string[] = [];
  const level = (raw: unknown, where: string): TagLock | undefined => {
    if (raw === undefined) return undefined;
    const r = TagLockSchema.safeParse(raw);
    if (r.success) return r.data;
    bad.push(`${where}: unknown lock ${JSON.stringify(raw)}`);
    return undefined;
  };
  for (const c of v.apdu) {
    const lock = level(c.lock, `apdu ${c.apdu}`);
    const got = isApduAllowed(c.apdu, c.intent, {
      passThrough: c.passThrough ?? true,
      chip: c.chip,
      ccSize: c.ccSize,
      lock,
      versionPending: c.versionPending,
    });
    if (got !== c.allowed) bad.push(`apdu ${c.intent} ${c.apdu} ${JSON.stringify(c)}`);
  }
  for (const c of v.frames) {
    const lock = level(c.lock, `frame ${c.frame}`);
    const got = isType2FrameAllowed(c.frame, { chip: c.chip }, lock);
    if (got !== c.allowed) bad.push(`frame ${c.frame} ${c.chip} lock=${lock ?? 'none'}`);
  }
  for (const [pageLock, verdict, want] of v.effective) {
    const w = level(want, 'effective');
    if (level(verdict, 'effective') && effectiveLock(pageLock, verdict) !== w)
      bad.push(`effective ${pageLock} ${verdict}`);
  }
  for (const [version, chip] of v.chips)
    if (type2ChipFromVersion(version) !== chip) bad.push(`chip ${version}`);
  for (const [tech, order, uid, want] of v.uids)
    if (canonicalTagUid(uid, tech, order) !== want) bad.push(`uid ${tech} ${order} ${uid}`);
  for (const seq of v.type4) {
    let gate: Type4Gate = type4GateNew();
    seq.steps.forEach((s, i) => {
      if ('probe' in s) {
        gate = type4Probe(gate, s.probe);
        return;
      }
      const got = isApduAllowed(s.apdu, 'write', { passThrough: true, type4: gate });
      if (got !== s.allowed) bad.push(`type4 "${seq.name}" step ${i + 1}`);
      if (s.allowed) gate = type4Observe(gate, s.apdu, s.resp);
    });
  }
  for (const seq of v.versionSeq ?? []) {
    let pending = false;
    seq.steps.forEach((s, i) => {
      const got = isApduAllowed(s.apdu, 'read', { passThrough: true, versionPending: pending });
      if (got !== s.allowed) bad.push(`versionSeq "${seq.name}" step ${i + 1}`);
      const more = ['9060000000', '90AF000000'].includes(s.apdu.toUpperCase());
      pending = got && more && s.resp.toUpperCase().endsWith('91AF');
    });
  }
  return bad;
}
