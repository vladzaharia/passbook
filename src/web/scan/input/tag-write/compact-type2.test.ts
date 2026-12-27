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
