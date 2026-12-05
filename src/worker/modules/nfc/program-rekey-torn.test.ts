import { beforeAll, describe, expect, it, vi } from 'vitest';
import { countingRandom } from './ntag424/sim/fixtures.ts';
import { Ntag424Sim } from './ntag424/sim/tag.ts';
import { type ProgramFixture, programFixture } from './program-test-fixtures.ts';
import { bytesToHex } from './sun.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let f: ProgramFixture;
let count: number;
beforeAll(async () => {
  f = await programFixture();
  const sim = await keyed(uidOf(0, 0));
  const at = sim.commands;
  await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
  count = sim.commands - at;
});

const uidOf = (n: number, phase: number) =>
  Uint8Array.from([0x04, 0x63, n, phase, 0x11, 0x22, 0x33]);
const hexKeys = (sim: Ntag424Sim) => sim.tag.keys.map((k) => bytesToHex(k as Uint8Array));

async function keyed(uid: Uint8Array) {
  const sim = new Ntag424Sim({ isoInSession: 'refuse', uid, random: countingRandom() });
  await f.finish(sim, f.port(await f.authority()));
  return sim;
}

describe('a rekey torn at each command, then holding the tag again', () => {
  it('is a hold of a known length', () => {
    expect(count).toBeGreaterThan(10);
    expect(count).toBeLessThanOrEqual(32);
  });

  for (let n = 1; n <= 32; n++) {
    for (const phase of ['after', 'before'] as const) {
      it(`command ${n}, ${phase === 'after' ? 'answer lost' : 'command lost'}`, async () => {
        if (n > count) return;
        const sim = await keyed(uidOf(n, phase === 'after' ? 1 : 2));
        const old = hexKeys(sim);
        sim.tearAt(sim.commands + n, phase);
        const { holds } = await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
        expect(holds).toBe(2);
        // The tag is on new keys, the database holds the same ones, and no key stayed the old one.
        await f.expectKeysMatch(sim);
        const now = hexKeys(sim);
        for (const k of [0, 2, 3, 4]) expect(now[k]).not.toBe(old[k]);
        expect(now[1]).toBe(old[1]);
        expect(sim.tag.versions).toEqual([129, 129, 129, 129, 129]);
        const rows = await f.rowsOf(sim);
        expect(rows.map((r) => r.state)).toEqual(['programmed', 'programmed']);
        expect(rows[1]).toMatchObject({ kek_version: null, sess_kek_version: null });
      });
    }
  }
});
