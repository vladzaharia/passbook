import { describe, expect, it } from 'vitest';
import { type2UserBytes } from '../../../../shared/tag-record-fit.ts';
import { card, image, tag } from './compact-type2.test-support.ts';
import { planCompact, programCompact } from './compact-type2.ts';
import { hex } from './write-type2.ts';

describe('a single compact Type 2 image', () => {
  it('preserves the factory lock prefix and publishes the header last, then verifies the full NDEF', async () => {
    const c = card();
    const result = await programCompact(tag, image(), c.relay);
    expect(result.ndef).toEqual(image().payload);
    expect(result.record).toEqual({
      state: 'present',
      location: 'type2',
      bytes: image().record?.bytes,
    });
    expect(c.writes[0]).toEqual('A205340300FE');
    expect(c.writes.at(-1)).toBe('A20534038891');
    expect(hex([...c.data.slice(16, 21)])).toEqual('0103A00C34');
    expect(c.data[159]).toBe(0xfe);
    expect(c.writes.every((frame) => /^A2(?:0[5-9A-F]|1[0-9A-F]|2[0-7])/.test(frame))).toBe(true);
  });
  it('rejects two entries on 213 and fits all eight on 215 with 188 bytes used', () => {
    const c = card();
    expect(() => planCompact('ntag213', [...c.data.slice(16, 160)], image(2))).toThrow();
    const full = planCompact(
      'ntag215',
      new Array<number>(type2UserBytes('ntag215')).fill(0),
      image(8),
    );
    expect(full.want[187]).toBe(0xfe);
    expect(full.want.slice(188).every((b) => b === 0)).toBe(true);
  });
  it('refuses a wrong UID, occupied page, unknown TLV, password, lock or short CC before any write', async () => {
    for (const offset of [0, 10, 14, 19, 51, 159, 160, 167, 168]) {
      const c = card();
      c.data[offset] = (c.data[offset] ?? 0) ^ 0x01;
      await expect(programCompact(tag, image(), c.relay)).rejects.toThrow();
      expect(c.writes).toHaveLength(0);
    }
  });
  it('stops after an incomplete command batch or a readback mismatch', async () => {
    const torn = card();
    await expect(
      programCompact(tag, image(), (frames) =>
        frames[0]?.startsWith('A2') ? Promise.resolve(['0A']) : torn.relay(frames),
      ),
    ).rejects.toThrow();
    const changed = card();
    await expect(
      programCompact(tag, image(), async (frames) => {
        const answer = await changed.relay(frames);
        if (changed.writes.length && frames[0] === '60') changed.data[100] = 0;
        return answer;
      }),
    ).rejects.toThrow();
  });
});

describe('a compact successor on the same held tag', () => {
  it.each([
    [8, 1],
    [1, 8],
    [2, 2],
  ] as const)(
    'replaces %i units with %i, including any trailing old pages before publishing',
    async (before, after) => {
      const c = card('ntag215');
      const read = await programCompact({ ...tag, chip: 'NTAG215' }, image(before), c.relay);
      c.writes.length = 0;
      const next = image(after, 2);
      const batches: string[][] = [];
      const result = await programCompact(read, next, (frames) => {
        if (frames[0]?.startsWith('A2')) batches.push(frames);
        return c.relay(frames);
      });
      expect(next.payload).not.toEqual(read.ndef);
      expect(result.ndef).toEqual(next.payload);
      expect(result.record).toMatchObject({ state: 'present', bytes: next.record?.bytes });
      expect(c.writes[0]).toBe('A2040300FE00');
      expect(batches.at(-1)).toEqual([c.writes.at(-1)]);
      const fresh = planCompact('ntag215', Array(type2UserBytes('ntag215')).fill(0), image(after));
      expect(c.data[16 + 1]).toBe(fresh.want[1]);
      expect(c.data.slice(16 + 139 + 7 * (after - 1), 520).every((b) => !b)).toBe(true);
      if (before > after) expect(c.writes).toContain('A23200000000');
    },
  );

  it('rejects a blank renewal, an occupied first write and a lost prior capture', async () => {
    const c = card();
    await expect(programCompact(tag, image(1, 2), c.relay)).rejects.toThrow();
    expect(c.writes).toHaveLength(0);
    const read = await programCompact(tag, image(), c.relay);
    c.writes.length = 0;
    for (const [initial, next] of [
      [read, image()],
      [tag, image()],
      [tag, image(1, 2)],
    ] as const) {
      await expect(programCompact(initial, next, c.relay)).rejects.toThrow();
      expect(c.writes).toHaveLength(0);
    }
    await expect(programCompact(read, image(1, 2), card().relay)).rejects.toThrow();
  });

  it('refuses stale, skipped, overlapping or unrelated successors without touching a page', async () => {
    const c = card();
    const read = await programCompact(tag, image(), c.relay);
    c.writes.length = 0;
    for (const next of [
      image(),
      image(1, 3),
      image(1, 2, 182),
      image(1, 2, 183, '0123456789abcdee'),
      { ...image(1, 2), payload: image().payload },
      { ...image(1, 2), payload: { type: 'U' as const, value: 'https://passbook.mobile/t/short' } },
      {
        ...image(1, 2),
        payload: { type: 'U' as const, value: 'https://example.test/t/abcdefghijklmnopqrstuX' },
      },
      { ...image(1, 2), record: { id: 'id', bytes: 'invalid' } },
    ]) {
      await expect(programCompact(read, next, c.relay)).rejects.toThrow();
      expect(c.writes).toHaveLength(0);
    }
  });

  it('refuses a valid but different predecessor URI or malformed predecessor before writing', async () => {
    const c = card();
    const read = await programCompact(tag, image(), c.relay);
    c.writes.length = 0;
    for (const value of [
      'https://passbook.mobile/t/abcdefghijklmnopqrstuX',
      'https://passbook.mobile/t/short',
    ]) {
      const capture = { ...read, ndef: { type: 'U' as const, value } };
      await expect(programCompact(capture, image(1, 2), c.relay)).rejects.toThrow();
      expect(c.writes).toHaveLength(0);
    }
  });

  it('compares prefix, header, URI, record, terminator and even the last unused byte', async () => {
    for (const [chip, offsets] of [
      ['ntag213', [16, 20, 21, 22, 27, 75, 158, 159]],
      ['ntag215', [16, 17, 23, 68, 153, 154, 155, 519]],
    ] as const) {
      const c = card(chip);
      const read = await programCompact({ ...tag, chip }, image(), c.relay);
      c.writes.length = 0;
      for (const offset of offsets) {
        c.data[offset] = (c.data[offset] ?? 0) ^ 1;
        await expect(programCompact(read, image(1, 2), c.relay)).rejects.toThrow();
        expect(c.writes).toHaveLength(0);
        c.data[offset] = (c.data[offset] ?? 0) ^ 1;
      }
    }
  });

  it('keeps the empty header if the final old pages did not acknowledge erasure', async () => {
    const c = card('ntag215');
    const read = await programCompact({ ...tag, chip: 'NTAG215' }, image(8), c.relay);
    c.writes.length = 0;
    await expect(
      programCompact(read, image(1, 2), async (frames) => {
        const reply = await c.relay(frames);
        if (frames.includes('A23200000000')) reply[reply.length - 1] = '00';
        return reply;
      }),
    ).rejects.toThrow();
    expect(hex([...c.data.slice(16, 20)])).toBe('0300FE00');
  });
});
