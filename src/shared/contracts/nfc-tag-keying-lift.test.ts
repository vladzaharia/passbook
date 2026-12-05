import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTagHold, verifyTagHold } from './nfc-tag-writes.ts';
import { transportAllows } from './reader-bridge.ts';

interface Frame {
  session: number;
  apdu: string;
  response: string;
  expect: 'challenge' | 'sent' | 'refused' | 'skipped';
  nowMs?: number;
}
interface LiftCase {
  name: string;
  transport: string;
  intent: 'program';
  nowMs: number;
  sessions: { uid: string; hold: unknown }[];
  frames: Frame[];
}
const UNJUDGED = 'unjudged';
const dec = (h: Buffer) => {
  const d = createDecipheriv('aes-128-cbc', Buffer.alloc(16), Buffer.alloc(16));
  d.setAutoPadding(false);
  return Buffer.concat([d.update(h), d.final()]);
};
const isZeroKey = (challenge: Buffer, part2: Buffer) => {
  const b = dec(challenge);
  const r = dec(part2);
  return r.subarray(16).equals(Buffer.concat([b.subarray(1), b.subarray(0, 1)]));
};
const READ_OK = ['9060000000', '903C0000010000', '90AF000000'];

interface Machine {
  program: boolean;
  hold: ReturnType<typeof parseTagHold>;
  stored: Buffer | typeof UNJUDGED | null;
  n71: number;
  spent: boolean;
  ended: boolean;
}

/** The machine the vector `format` states, as the shells copy it. */
function run(c: LiftCase): string[] {
  const ms: Machine[] = c.sessions.map((s) => {
    const hold = parseTagHold(s.hold);
    const v = hold && verifyTagHold(hold, { id: hold.id, intent: c.intent, uid: s.uid }, c.nowMs);
    return {
      program: !!v?.ok && hold?.intent === 'program',
      hold,
      stored: null,
      n71: 0,
      spent: false,
      ended: false,
    };
  });
  return c.frames.map((f) => {
    const m = ms[f.session] as Machine;
    if (m.ended) return 'skipped';
    const refuse = () => {
      m.ended = true;
      return 'refused';
    };
    const a = Buffer.from(f.apdu, 'hex');
    const r = Buffer.from(f.response, 'hex');
    if (a[0] !== 0x90) return 'sent';
    if (!m.program) return READ_OK.includes(f.apdu.toUpperCase()) ? 'sent' : refuse();
    if (a[1] === 0x71 || a[1] === 0xaa) {
      if (a[1] === 0x71) {
        if (f.apdu.toUpperCase() !== '9071000002000000') return refuse();
        if (m.n71 >= (m.spent ? 4 : 1)) return refuse();
        m.n71++;
      }
      if (r.length >= 2 && r[r.length - 2] === 0x91 && r[r.length - 1] === 0xaf) {
        m.stored = r.length === 18 ? r.subarray(0, 16) : UNJUDGED;
        return 'challenge';
      }
      return 'sent';
    }
    if (a[1] !== 0xaf || (a.length !== 37 && a.length !== 38)) return 'sent';
    if (m.stored === UNJUDGED) return refuse();
    const part2 = a.subarray(5, 37);
    if (m.stored === null || !isZeroKey(m.stored, part2)) return 'sent';
    const h = m.hold;
    const lift =
      !m.spent &&
      h?.purpose === 'blank' &&
      h.challenge?.toUpperCase() === m.stored.toString('hex').toUpperCase() &&
      h.part2Sha256?.toLowerCase() === createHash('sha256').update(part2).digest('hex') &&
      transportAllows('key', c.transport) &&
      (f.nowMs ?? c.nowMs) < h.expiresAt;
    if (!lift) return refuse();
    m.spent = true;
    return 'sent';
  });
}

const NAMES = [
  'bound part two, 38 bytes, sent once',
  'bound part two, 37 bytes',
  'USB reader may lift',
  'page-made part two, zero key, other bytes',
  'replay: a second zero-key part two',
  'replay of the bound part two on a new challenge',
  'another card than the held one: no hold, 90 71 refused',
  'after the deadline',
  'hold expired before the session: no hold, 90 71 refused',
  'Bluetooth never lifts',
  'BLE reader with a valid bind refused',
  'no hold: 90 71 refused under read',
  'a rekey hold lifts nothing',
  'hold without a bind lifts nothing',
  'hold with no purpose refuses the part two',
  'purpose program does not parse: HOLD_UNVERIFIED, 90 71 refused',
  'blank purpose on a write hold does not parse: 90 71 refused',
  'hash over the whole APDU does not match',
  'hold challenge differs from the card answer',
  'LRP sentinel: a 32-byte 91AF answer, then the bound part two is refused',
  'second 90 71 before the lift is refused',
  'the fifth 90 71 in a session is refused',
  'keyNo 01 on 90 71 is refused',
  'a non-zero-key part two under a blank hold is sent',
  'bind verified in session 0, part two in session 1, refused',
  'rotated bind: the old part two is refused',
  'rotated bind: the new part two is sent once, then refused',
  '90 AA stores a challenge, a page-made zero-key part two is refused',
  'a challenge from CLA 80 is not stored, the part two passes',
];

describe('ev2-zero-key-lift vectors', () => {
  const v = JSON.parse(readFileSync('test/vectors/ev2-zero-key-lift.json', 'utf8')) as {
    version: number;
    cases: LiftCase[];
  };
  it('names every case the design lists', () => {
    expect(v.version).toBe(2);
    expect(v.cases.map((c) => c.name)).toEqual(NAMES);
  });
  for (const c of v.cases)
    it(c.name, () => {
      expect(run(c)).toEqual(c.frames.map((f) => f.expect));
    });
});
