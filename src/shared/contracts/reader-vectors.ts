import { canonicalTagUid } from './nfc-tag-read.ts';
import type { TagLock } from './nfc-tag-writes.ts';
import { type Type4Gate, type4GateNew, type4Observe, type4Probe } from './reader-allow-type4.ts';
import { type Type2Chip, type2ChipFromVersion } from './reader-allow-write.ts';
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
  }[];
  frames: { frame: string; chip: Type2Chip; allowed: boolean; lock?: TagLock }[];
  chips: [string, Type2Chip][];
  uids: [string, 'msb' | 'lsb', string, string][];
  type4: {
    name: string;
    steps: ({ probe: string } | { apdu: string; resp: string; allowed: boolean })[];
  }[];
}

/** Every vector the TypeScript matcher disagrees with, as one line each. */
export function readerVectorMismatches(v: ReaderVectors): string[] {
  const bad: string[] = [];
  for (const c of v.apdu) {
    const got = isApduAllowed(c.apdu, c.intent, {
      passThrough: c.passThrough ?? true,
      chip: c.chip,
      ccSize: c.ccSize,
      lock: c.lock,
    });
    if (got !== c.allowed) bad.push(`apdu ${c.intent} ${c.apdu} ${JSON.stringify(c)}`);
  }
  for (const c of v.frames) {
    const got = isType2FrameAllowed(c.frame, { chip: c.chip }, c.lock);
    if (got !== c.allowed) bad.push(`frame ${c.frame} ${c.chip} lock=${c.lock ?? 'none'}`);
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
  return bad;
}
