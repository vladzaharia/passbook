import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { countingRandom } from './ntag424/sim/fixtures.ts';
import { programTag } from './ntag424/sim/program.ts';
import { Ntag424Sim } from './ntag424/sim/tag.ts';
import { type ProgramFixture, programFixture } from './program-test-fixtures.ts';
import { bytesToHex } from './sun.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let f: ProgramFixture;
beforeAll(async () => {
  f = await programFixture();
});

const uidOf = (n: number, phase = 0) => Uint8Array.from([0x04, 0x62, n, phase, 0x11, 0x22, 0x33]);
const newSim = (uid: Uint8Array) =>
  new Ntag424Sim({ isoInSession: 'refuse', uid, random: countingRandom() });
const hexKeys = (sim: Ntag424Sim) => sim.tag.keys.map((k) => bytesToHex(k as Uint8Array));

/** A tag programmed blank, ready to be rekeyed. */
async function keyed(uid: Uint8Array) {
  const sim = newSim(uid);
  await f.finish(sim, f.port(await f.authority()));
  return sim;
}

describe('rekeying a keyed tag in place', () => {
  it('swaps K0, K2, K3 and K4 and keeps K1; the database follows the tag', async () => {
    const sim = await keyed(uidOf(1));
    const before = hexKeys(sim);
    const { holds } = await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
    expect(holds).toBe(1);
    const after = hexKeys(sim);
    for (const n of [0, 2, 3, 4]) expect(after[n]).not.toBe(before[n]);
    expect(after[1]).toBe(before[1]);
    expect(sim.tag.versions).toEqual([129, 129, 129, 129, 129]);
    await f.expectKeysMatch(sim);
    const rows = await f.rowsOf(sim);
    expect(rows.map((r) => [r.state, r.step])).toEqual([
      ['programmed', 'done'],
      ['programmed', 'done'],
    ]);
    const audit = await all<{ detail: string }>(
      f.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'nfc_tag.rekeyed'",
    );
    expect(audit.length).toBeGreaterThan(0);
  });

  it('a second rekey alternates the version byte back and ends on new keys again', async () => {
    const sim = await keyed(uidOf(2));
    await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
    const first1 = hexKeys(sim);
    await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
    const second = hexKeys(sim);
    for (const n of [0, 2, 3, 4]) expect(second[n]).not.toBe(first1[n]);
    expect(sim.tag.versions).toEqual([1, 1, 1, 1, 1]);
    await f.expectKeysMatch(sim);
    const gen = await first<{ rekey_gen: number }>(
      f.kit.env.DB,
      'SELECT rekey_gen FROM nfc_tag_admin_keys WHERE tag_id = ?',
      [(await f.stored(sim))?.tagId],
    );
    expect(gen?.rekey_gen).toBe(2);
  });

  it('a tag the org does not have is not rekeyable', async () => {
    const sim = newSim(uidOf(3));
    await expect(
      programTag(f.sendOf(sim), f.port(await f.authority()), 'rekey'),
    ).rejects.toMatchObject({
      code: 'TAG_NOT_REKEYABLE',
    });
  });
});
