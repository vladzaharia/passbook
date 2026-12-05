import { describe, expect, it } from 'vitest';
import vectors from '../../../../../test/vectors/tag-write.json';
import { TYPE2_CHIPS, type Type2Chip } from '../../../../shared/contracts/reader-allow-write.ts';
import { isType2FrameAllowed } from '../../../../shared/contracts/reader-bridge.ts';
import { planType2Lock } from './lock-plan.ts';
import { type KnownType2Chip, tagLinkUri, uriRecord } from './ndef.ts';
import { type2Sim } from './type2-sim.ts';
import { compareReadBack, planType2Format, planType2Write, runFrames } from './write-type2.ts';

const CHIPS = Object.keys(TYPE2_CHIPS) as KnownType2Chip[];
const ULTRALIGHT = CHIPS.filter((c) => TYPE2_CHIPS[c].format !== undefined);
const bytes = (h: string) => (h.match(/../g) ?? []).map((x) => Number.parseInt(x, 16));
const link = [uriRecord(tagLinkUri('https://passbook.mobile', 'AbCdEfGhIjKlMnOpQrStUv'))];
const FACTORY_CC: Record<string, number[]> = {
  ntag213: [0xe1, 0x10, 0x12, 0],
  ntag215: [0xe1, 0x10, 0x3e, 0],
  ntag216: [0xe1, 0x10, 0x6d, 0],
};
/** The CC a formatted chip carries: its factory CC, or the format value on an Ultralight. */
const ccFor = (chip: KnownType2Chip): number[] =>
  FACTORY_CC[chip] ?? [0xe1, 0x10, TYPE2_CHIPS[chip as 'mf0ul11'].format ?? 0, 0];
const num = (o: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [Number(k), v]));

interface Vector {
  name: string;
  chip: KnownType2Chip;
  tag: string;
  cc?: string;
  uri?: string;
  lock?: 'none' | 'password' | 'permanent';
  input?: Record<string, unknown>;
  refused?: string;
  need?: number;
  have?: number;
  frames?: string[];
  responses?: string[];
  answers?: Record<string, string>;
  lockFlag?: boolean;
  blank?: { cc: string; refused: string; frame: string; response: string };
  readBack?: {
    reads: string[];
    expect: Record<string, string>;
    mask?: Record<string, string>;
    responses: string[];
    mismatch?: number | null;
  };
}
const cases = vectors.cases as Vector[];
const DATA_TAGS = ['link', 'exact', 'over', 'mismatch', 'format'];

describe('tag-write vectors', () => {
  it('cover every chip with eight cases, and a format case on each Ultralight', () => {
    for (const chip of CHIPS)
      expect(cases.filter((c) => c.chip === chip)).toHaveLength(ULTRALIGHT.includes(chip) ? 9 : 8);
  });

  for (const c of cases) {
    it(c.name, () => {
      if (DATA_TAGS.includes(c.tag)) {
        const cc = bytes(c.cc ?? '');
        const r = planType2Write({ chip: c.chip, cc, records: [uriRecord(c.uri ?? '')] });
        if (c.refused) {
          expect(r).toMatchObject({ ok: false, reason: c.refused, need: c.need, have: c.have });
          return;
        }
        if (!r.ok) throw new Error(r.reason);
        expect(r.plan.frames).toEqual(c.frames);
        expect(r.plan.readBack.reads.map((x) => x.frame)).toEqual(c.readBack?.reads);
        expect(r.plan.readBack.expect).toEqual(num(c.readBack?.expect));
        expect(compareReadBack(r.plan.readBack, c.readBack?.responses ?? [])).toBe(
          c.readBack?.mismatch ?? null,
        );
        if (c.blank) {
          const blank = bytes(c.blank.cc);
          expect(planType2Write({ chip: c.chip, cc: blank, records: link })).toMatchObject({
            reason: c.blank.refused,
          });
          const f = planType2Format({ chip: c.chip, cc: blank });
          expect(f.ok && f.plan.frame).toBe(c.blank.frame);
          expect(isType2FrameAllowed(c.blank.frame, { chip: c.chip })).toBe(true);
        }
      } else {
        const r = planType2Lock({ chip: c.chip, lock: c.lock ?? 'none', ...c.input });
        if (c.refused) {
          expect(r).toEqual({ ok: false, reason: c.refused });
          return;
        }
        if (!r.ok) throw new Error(r.reason);
        expect(r.plan.frames).toEqual(c.frames);
        expect(r.plan.lockFlag).toBe(c.lockFlag);
        expect(r.plan.answers).toEqual(num(c.answers));
        expect(r.plan.readBack?.reads.map((x) => x.frame)).toEqual(c.readBack?.reads);
        if (r.plan.readBack && c.readBack) {
          expect(r.plan.readBack.expect).toEqual(num(c.readBack.expect));
          expect(r.plan.readBack.mask).toEqual(c.readBack.mask && num(c.readBack.mask));
          expect(compareReadBack(r.plan.readBack, c.readBack.responses)).toBeNull();
        }
      }
    });
  }

  it('every frame of every vector passes the allow-list for its chip', () => {
    for (const c of cases) {
      const frames = [...(c.frames ?? []), ...(c.readBack?.reads ?? []), c.blank?.frame ?? ''];
      for (const f of frames.filter(Boolean))
        expect(
          isType2FrameAllowed(f, { chip: c.chip }, c.lockFlag ? 'permanent' : 'none'),
          `${c.name} ${f}`,
        ).toBe(true);
    }
  });
});

describe('write plan', () => {
  it('writes an empty TLV to page 4 first, pages 5 on, then the real page 4; never pages 0 to 3', () => {
    for (const chip of CHIPS) {
      const r = planType2Write({ chip, cc: ccFor(chip), records: link });
      if (!r.ok) throw new Error(r.reason);
      expect(r.plan.pages[0]).toBe(4);
      expect(r.plan.frames[0]).toBe('A2040300FE00');
      expect(r.plan.pages.at(-1)).toBe(4);
      expect(r.plan.frames.at(-1)).not.toBe(r.plan.frames[0]);
      const middle = r.plan.pages.slice(1, -1);
      expect(middle).toEqual([...middle].sort((a, b) => a - b));
      expect(middle.every((p) => p >= 5)).toBe(true);
      for (const f of r.plan.frames) expect(isType2FrameAllowed(f, { chip })).toBe(true);
    }
  });

  it('refuses an unknown chip, an unformatted tag and a message over the CC size', () => {
    const base = { cc: ccFor('ntag213'), records: link };
    expect(planType2Write({ ...base, chip: 'unknown' })).toEqual({
      ok: false,
      reason: 'UNKNOWN_CHIP',
    });
    expect(planType2Write({ ...base, chip: 'ntag999' as Type2Chip })).toEqual({
      ok: false,
      reason: 'UNKNOWN_CHIP',
    });
    expect(planType2Write({ ...base, chip: 'ntag213', cc: [0, 0, 0, 0] })).toMatchObject({
      reason: 'NOT_FORMATTED',
    });
    expect(planType2Write({ ...base, chip: 'ntag213', cc: [0xe2, 0x10, 0x12, 0] })).toMatchObject({
      reason: 'NOT_FORMATTED',
    });
    expect(planType2Write({ ...base, chip: 'ntag213', cc: [0xe1, 0x10, 5, 0] })).toMatchObject({
      reason: 'TOO_LARGE',
      need: 48,
      have: 40,
    });
  });

  it('refuses a read-only tag, a CC of another version and set lock bits', () => {
    const base = { chip: 'ntag215' as const, records: link };
    const refused = (cc: number[], locks?: number[]) =>
      planType2Write({ ...base, cc, ...(locks ? { locks } : {}) });
    expect(refused([0xe1, 0x10, 0x3e, 0x0f])).toMatchObject({ reason: 'READ_ONLY' });
    expect(refused([0xe1, 0x10, 0x3e, 0x01])).toMatchObject({ reason: 'READ_ONLY' });
    expect(refused([0xe1, 0x20, 0x3e, 0])).toMatchObject({ reason: 'READ_ONLY' });
    expect(refused([0xe1, 0x00, 0x3e, 0])).toMatchObject({ reason: 'READ_ONLY' });
    expect(refused(ccFor('ntag215'), [0, 8])).toMatchObject({ reason: 'READ_ONLY' });
    expect(refused(ccFor('ntag215'), [0, 0, 0, 0, 0])).toMatchObject({ ok: true });
  });

  it('stops at a failed frame: nothing after it is attempted', async () => {
    for (const chip of CHIPS) {
      const r = planType2Write({ chip, cc: ccFor(chip), records: link });
      if (!r.ok) throw new Error(r.reason);
      for (let k = 0; k < r.plan.frames.length; k++) {
        const sent: string[] = [];
        const out = await runFrames(r.plan.frames, async (f) => {
          sent.push(f);
          return sent.length - 1 === k ? null : '0A';
        });
        expect(out).toEqual({ ok: false, failedAt: k });
        expect(sent).toEqual(r.plan.frames.slice(0, k + 1));
      }
    }
  });

  it('formats a blank Ultralight once with the chip CC, and refuses any other page 3', () => {
    for (const chip of ULTRALIGHT) {
      const blank = planType2Format({ chip, cc: [0, 0, 0, 0] });
      if (!blank.ok) throw new Error(blank.reason);
      const size = TYPE2_CHIPS[chip as 'mf0ul11'].format ?? 0;
      expect(blank.plan.frame).toBe(
        `A203E110${size.toString(16).padStart(2, '0').toUpperCase()}00`,
      );
      expect(isType2FrameAllowed(blank.plan.frame, { chip })).toBe(true);
      expect(blank.plan.readBack.reads.map((x) => x.frame)).toEqual(['3000']);
      expect(planType2Write({ chip, cc: [0, 0, 0, 0], records: link })).toMatchObject({
        reason: 'NEEDS_FORMAT',
      });
      for (const cc of [[0, 0, 0, 1], [0xe1, 0x10, size, 0], [0xe1, 0x10, size, 0x0f], []])
        expect(planType2Format({ chip, cc })).toEqual({ ok: false, reason: 'NOT_BLANK' });
    }
    expect(planType2Format({ chip: 'ntag213', cc: [0, 0, 0, 0] })).toEqual({
      ok: false,
      reason: 'NO_FORMAT',
    });
    expect(planType2Format({ chip: 'unknown', cc: [0, 0, 0, 0] })).toEqual({
      ok: false,
      reason: 'UNKNOWN_CHIP',
    });
  });

  it('formats on the simulated tag, then writes the link and reads it back', async () => {
    for (const chip of ULTRALIGHT) {
      const sim = type2Sim(chip);
      const f = planType2Format({ chip, cc: [0, 0, 0, 0] });
      if (!f.ok) throw new Error(f.reason);
      expect(await sim.send(f.plan.frame)).toBe('0A');
      const cc = bytes(((await sim.send('3003')) ?? '').slice(0, 8));
      const w = planType2Write({ chip, cc, records: link });
      if (!w.ok) throw new Error(w.reason);
      expect(await runFrames(w.plan.frames, sim.send)).toEqual({ ok: true });
      const reads = await Promise.all(w.plan.readBack.reads.map((x) => sim.send(x.frame)));
      expect(compareReadBack(w.plan.readBack, reads as string[])).toBeNull();
    }
  });
});

describe('read-back and runner', () => {
  it('reports a short, wrong or uncovered page at the first page it concerns', () => {
    const r = planType2Write({ chip: 'ntag213', cc: ccFor('ntag213'), records: link });
    if (!r.ok) throw new Error(r.reason);
    expect(compareReadBack(r.plan.readBack, [])).toBe(4);
    expect(compareReadBack({ reads: [], expect: { 9: 'AABBCCDD' } }, [])).toBe(9);
    expect(compareReadBack({ reads: [], expect: {} }, [])).toBeNull();
  });

  it('compares only the bytes a mask sets', () => {
    const plan = {
      reads: [{ frame: '3004', start: 4 }],
      expect: { 5: 'AABB0000' },
      mask: { 5: 'FFFF0000' },
    };
    const tail = '0'.repeat(16);
    expect(compareReadBack(plan, [`00000000AABB9999${tail}`])).toBeNull();
    expect(compareReadBack(plan, [`00000000AABA9999${tail}`])).toBe(5);
  });

  it('stops at an answer that is not the one a frame must give', async () => {
    const sent: string[] = [];
    const out = await runFrames(
      ['A', 'B', 'C'],
      async (f) => {
        sent.push(f);
        return f === 'B' ? 'E5F7' : '0A';
      },
      { 1: 'E5F6' },
    );
    expect(out).toEqual({ ok: false, failedAt: 1 });
    expect(sent).toEqual(['A', 'B']);
  });

  it('counts a write as done only on the ACK 0A, not on any other answer', async () => {
    for (const answer of ['00', '01', '04', '05', '0B', '0A0A', '']) {
      const sent: string[] = [];
      const out = await runFrames(['A2040300FE00', 'A205AABBCCDD'], async (f) => {
        sent.push(f);
        return answer;
      });
      expect(out, answer).toEqual({ ok: false, failedAt: 0 });
      expect(sent).toHaveLength(1);
    }
    expect(await runFrames(['A205AABBCCDD', '3004'], async () => '0A')).toEqual({ ok: true });
  });

  it('matches a read on its leading bytes only', async () => {
    const send = async () => `AABBCCDD${'0'.repeat(24)}`;
    expect(await runFrames(['3004'], send, { 0: 'AABBCCDD' })).toEqual({ ok: true });
    expect(await runFrames(['3004'], send, { 0: 'AABBCCDE' })).toEqual({ ok: false, failedAt: 0 });
  });

  it('allows page 2 only as exactly 00 00 FF FF with the lock flag', () => {
    const chip = { chip: 'ntag213' as const };
    expect(isType2FrameAllowed('A2020000FFFF', chip, 'permanent')).toBe(true);
    expect(isType2FrameAllowed('A2020000FFFF', chip, 'none')).toBe(false);
    for (const f of ['A2020000FF00', 'A20200000008', 'A2020000FFFE', 'A2020100FFFF'])
      expect(isType2FrameAllowed(f, chip, 'permanent'), f).toBe(false);
  });
});
