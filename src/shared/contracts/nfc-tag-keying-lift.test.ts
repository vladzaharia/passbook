import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTagHold, verifyTagHold } from './nfc-tag-writes.ts';
import { isApduAllowed, transportAllows } from './reader-bridge.ts';

interface Frame {
  session: number;
  apdu?: string;
  response?: string;
  hold?: unknown;
  answer?: string;
  expect: 'challenge' | 'sent' | 'refused' | 'skipped' | 'held';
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
interface Machine {
  program: boolean;
  hold: ReturnType<typeof parseTagHold>;
  holdId: string | null;
  stored: Buffer | typeof UNJUDGED | null;
  n71: number;
  versionPending: boolean;
  spent: boolean;
  ended: boolean;
}

/** The machine the vector `format` states, as the shells copy it. */
function run(c: LiftCase): { out: string[]; codes: (string | undefined)[] } {
  const codes: (string | undefined)[] = [];
  const ms: Machine[] = c.sessions.map((s) => {
    const hold = parseTagHold(s.hold);
    const v = hold && verifyTagHold(hold, { id: hold.id, intent: c.intent, uid: s.uid }, c.nowMs);
    return {
      program: !!v?.ok && hold?.intent === 'program',
      hold: v?.ok ? hold : null,
      holdId: hold?.id ?? null,
      stored: null,
      n71: 0,
      versionPending: false,
      spent: false,
      ended: false,
    };
  });
  const out = c.frames.map((f, i) => {
    const m = ms[f.session] as Machine;
    if (m.ended) return 'skipped';
    const refuse = (code?: string) => {
      m.ended = true;
      if (f.apdu !== undefined || code) codes[i] = code ?? 'APDU_REFUSED';
      return 'refused';
    };
    if (m.hold && (f.nowMs ?? c.nowMs) >= m.hold.expiresAt) return refuse('HOLD_EXPIRED');
    if (f.apdu === undefined) {
      const nh = parseTagHold(f.hold);
      const verdict = nh
        ? verifyTagHold(
            nh,
            { id: nh.id, intent: c.intent, uid: c.sessions[f.session]?.uid ?? '' },
            f.nowMs ?? c.nowMs,
          )
        : null;
      const old = m.hold;
      const low = (x?: string) => x?.toLowerCase();
      const bindMoved =
        !!old &&
        (old.challenge !== undefined || old.part2Sha256 !== undefined) &&
        (low(old.challenge) !== low(nh?.challenge) ||
          low(old.part2Sha256) !== low(nh?.part2Sha256));
      const fixed =
        !nh ||
        (m.holdId !== null && m.holdId !== nh.id) ||
        bindMoved ||
        (!!old && old.purpose !== nh.purpose);
      if (fixed || !verdict?.ok) {
        return refuse(fixed ? 'HOLD_UNVERIFIED' : (verdict as { code: string }).code);
      }
      m.hold = nh;
      m.holdId = nh.id;
      m.program = true;
      return 'held';
    }
    const apdu = f.apdu;
    const a = Buffer.from(apdu, 'hex');
    const r = Buffer.from(f.response ?? '', 'hex');
    const more = r.length >= 2 && r[r.length - 2] === 0x91 && r[r.length - 1] === 0xaf;
    const up = apdu.toUpperCase();
    if (
      !isApduAllowed(apdu, m.program ? 'program' : 'read', {
        passThrough: true,
        versionPending: m.versionPending,
      })
    )
      return refuse();
    if (!m.program) {
      m.versionPending = more && (up === '9060000000' || up === '90AF000000');
      return 'sent';
    }
    if (a[0] !== 0x90) return 'sent';
    if (a[1] === 0x71 || a[1] === 0xaa) {
      if (a[1] === 0x71 && m.hold?.purpose === 'blank') {
        if (up !== '9071000002000000') return refuse();
        if (m.n71 >= (m.spent ? 4 : 1)) return refuse();
        m.n71++;
      }
      if (more) {
        m.stored = r.length === 18 ? r.subarray(0, 16) : UNJUDGED;
        return 'challenge';
      }
      return 'sent';
    }
    if (
      a[1] !== 0xaf ||
      a[2] !== 0 ||
      a[3] !== 0 ||
      a[4] !== 0x20 ||
      (a.length !== 37 && a.length !== 38)
    )
      return 'sent';
    if (m.stored === null || m.stored === UNJUDGED) return refuse();
    const part2 = a.subarray(5, 37);
    if (!isZeroKey(m.stored, part2)) return 'sent';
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
  return { out, codes };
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
  '90 AA is refused by the allow-list, then skipped',
  'CLA 80 is refused by the allow-list, then skipped',
  'part two first in a new program session is refused',
  'page-made zero-key part two resent in a new session under a rekey hold is refused',
  'rekey hold: second 90 71 (reauth)',
  'rekey hold: keyNo 01 on 90 71 passes',
  'program hold with no purpose: second 90 71 passes',
  'production path: read frames, pre-hold, 90 71, re-fetch with the bind, bound part two sent',
  're-fetch resets nothing: a second 90 71 after the same body is refused',
  're-fetch with a different id is refused',
  'lift spent, re-fetch with a new bind is refused, the new part two is skipped',
  're-fetch whose hold has expired is refused',
  'rekey hold: Lc 21 is not a part two, sent',
  'hold id is fixed by the first hold named, verified or not',
  're-fetch: bind compare is case-insensitive',
  're-fetch dropping a held bind is refused',
  're-fetch changing the purpose is refused',
  'a 90 71 at the deadline is refused HOLD_EXPIRED',
  'an allowed APDU after the deadline is refused HOLD_EXPIRED',
];

describe('ev2-zero-key-lift vectors', () => {
  const v = JSON.parse(readFileSync('test/vectors/ev2-zero-key-lift.json', 'utf8')) as {
    version: number;
    cases: LiftCase[];
  };
  it('names every case the design lists', () => {
    expect(v.version).toBe(5);
    expect(v.cases.map((c) => c.name)).toEqual(NAMES);
  });
  for (const c of v.cases)
    it(c.name, () => {
      const got = run(c);
      expect(got.out).toEqual(c.frames.map((f) => f.expect));
      expect(c.frames.map((_, i) => got.codes[i] ?? null)).toEqual(
        c.frames.map((f) => f.answer ?? null),
      );
    });
});
