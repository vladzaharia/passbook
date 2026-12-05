import { beforeAll, describe, expect, it, vi } from 'vitest';
import { keysetAdmin } from '../scan/sun-test-fixtures.ts';
import { importTags } from './import.ts';
import { cbcDecrypt } from './ntag424/aes.ts';
import { concat, ZERO16 } from './ntag424/bytes.ts';
import { countingRandom } from './ntag424/sim/fixtures.ts';
import { programTag, type Send } from './ntag424/sim/program.ts';
import { Ntag424Sim } from './ntag424/sim/tag.ts';
import { type ProgramFixture, programFixture } from './program-test-fixtures.ts';
import { bytesToHex, hexToBytes } from './sun.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let f: ProgramFixture;
beforeAll(async () => {
  f = await programFixture();
});

const uidOf = (n: number) => Uint8Array.from([0x04, 0x64, n, 0x10, 0x11, 0x22, 0x33]);
const newSim = (uid: Uint8Array, iso: 'refuse' | 'end' = 'refuse') =>
  new Ntag424Sim({ isoInSession: iso, uid, random: countingRandom() });
const hexKeys = (sim: Ntag424Sim) => sim.tag.keys.map((k) => bytesToHex(k as Uint8Array));
const rotl = (b: Uint8Array) => concat(b.slice(1), b.slice(0, 1));
const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

type Wire = { apdu: Uint8Array; answer: Uint8Array };

/** What a relay between the device and the tag sees: every command and every answer, in order. */
function recorded(
  sim: Ntag424Sim,
  wire: Wire[],
  rewrite?: (apdu: Uint8Array) => Uint8Array | null,
): Send {
  return async (apdu) => {
    const faked = rewrite?.(apdu);
    const answer = faked ?? (await sim.transceive(apdu));
    wire.push({ apdu, answer });
    return answer;
  };
}

/** Whether any authentication in the transcript was made under `key`: part 2 decrypts to RndA, then RndB rotated. */
async function opensUnder(key: Uint8Array, wire: Wire[]): Promise<boolean> {
  for (let i = 0; i + 1 < wire.length; i++) {
    const first = wire[i] as Wire;
    if (first.apdu[1] !== 0x71 || first.answer.length !== 18) continue;
    const part2 = wire.slice(i + 1).find((w) => w.apdu[1] === 0xaf && w.apdu.length === 38);
    if (!part2) continue;
    const rndB = await cbcDecrypt(key, ZERO16, first.answer.slice(0, 16));
    const plain = await cbcDecrypt(key, ZERO16, part2.apdu.slice(5, 37));
    if (equal(plain.slice(16), rotl(rndB))) return true;
  }
  return false;
}

const onWire = (wire: Wire[], key: string) =>
  wire.some((w) => `${bytesToHex(w.apdu)}${bytesToHex(w.answer)}`.includes(key));

describe('what a relay sees of a rekey', () => {
  it('opens under no zero key and carries no key bytes; a first keying opens under zeros', async () => {
    const control: Wire[] = [];
    const sim = newSim(uidOf(1));
    await programTag(recorded(sim, control), f.port(await f.authority()), 'blank');
    expect(await opensUnder(ZERO16, control)).toBe(true);

    const before = await f.stored(sim);
    const oldKeys = hexKeys(sim);
    const wire: Wire[] = [];
    await programTag(recorded(sim, wire), f.port(await f.authority()), 'rekey');
    const now = hexKeys(sim);
    expect(await opensUnder(ZERO16, wire)).toBe(false);
    expect(await opensUnder(before?.k0 as Uint8Array, wire)).toBe(true);
    for (const n of [0, 2, 3, 4]) {
      expect(now[n]).not.toBe(oldKeys[n]);
      expect(onWire(wire, now[n] as string)).toBe(false);
      expect(onWire(wire, oldKeys[n] as string)).toBe(false);
    }
    expect(onWire(wire, bytesToHex(f.keyset.meta))).toBe(false);
    await f.expectKeysMatch(sim);
  });
});

describe('a rekey that lies about what the tag holds', () => {
  it('a read-back of another host ends the hold; the old keys stay and the next hold completes', async () => {
    const sim = newSim(uidOf(2));
    await f.finish(sim, f.port(await f.authority()));
    const before = await f.stored(sim);
    const port = f.port(await f.authority(), {
      url: (url) => {
        const u = new URL(url);
        u.host = 'evil.test';
        return u.toString();
      },
    });
    await expect(programTag(f.sendOf(sim), port, 'rekey')).rejects.toMatchObject({
      code: 'TAG_PROGRAM_FAILED',
    });
    // The tag took the new keys, the database kept the old ones: nothing was swapped on the word of the read-back.
    const stored = await f.stored(sim);
    expect(bytesToHex(stored?.k0 as Uint8Array)).toBe(bytesToHex(before?.k0 as Uint8Array));
    expect(hexKeys(sim)[0]).not.toBe(bytesToHex(before?.k0 as Uint8Array));
    await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
    await f.expectKeysMatch(sim);
    expect(sim.tag.versions).toEqual([129, 129, 129, 129, 129]);
  });

  it('a read-back that does not verify under the new keys ends the hold with the old keys kept', async () => {
    const sim = newSim(uidOf(3));
    await f.finish(sim, f.port(await f.authority()));
    const before = await f.stored(sim);
    const port = f.port(await f.authority(), {
      url: (url) => url.replace(/m=[0-9A-Fa-f]{16}/, 'm=0000000000000000'),
    });
    await expect(programTag(f.sendOf(sim), port, 'rekey')).rejects.toMatchObject({
      code: 'TAG_PROGRAM_FAILED',
    });
    const stored = await f.stored(sim);
    expect(bytesToHex(stored?.k2 as Uint8Array)).toBe(bytesToHex(before?.k2 as Uint8Array));
  });

  it('a relay that answers ChangeKey 0 itself is caught: the tag cannot prove the new K0 and the old keys stay committed', async () => {
    const sim = newSim(uidOf(4), 'end');
    await f.finish(sim, f.port(await f.authority()));
    const before = await f.stored(sim);
    const oldK0 = hexKeys(sim)[0];
    const port = f.port(await f.authority());
    const wire: Wire[] = [];
    const skip = (apdu: Uint8Array) =>
      apdu[1] === 0xc4 && apdu[5] === 0 ? Uint8Array.from([0x91, 0x00]) : null;
    // The response check cannot tell (ChangeKey 0 answers a bare 9100) and the read-back verifies K1 and K2, which did change.
    await expect(programTag(recorded(sim, wire, skip), port, 'rekey')).rejects.toMatchObject({
      code: 'TAG_PROGRAM_FAILED',
    });
    expect(hexKeys(sim)[0]).toBe(oldK0);
    const stored = await f.stored(sim);
    expect(bytesToHex(stored?.k0 as Uint8Array)).toBe(bytesToHex(before?.k0 as Uint8Array));
    expect(bytesToHex(stored?.k2 as Uint8Array)).toBe(bytesToHex(before?.k2 as Uint8Array));
    const rows = await f.rowsOf(sim);
    const open = rows.find((r) => r.state === 'interrupted');
    expect(open).toMatchObject({ error_code: 'TAG_PROGRAM_FAILED' });
    expect(open?.kek_version).not.toBeNull();
  });

  it('a relay that forges the proof is refused: part 3 must verify under the new K0', async () => {
    const sim = newSim(uidOf(7));
    await f.finish(sim, f.port(await f.authority()));
    const before = await f.stored(sim);
    const port = f.port(await f.authority());
    const forged: typeof port = {
      ...port,
      result: (id, req) =>
        port.result(id, req.prove ? { ...req, prove: [`${'00'.repeat(32)}9100`] } : req),
    };
    await expect(programTag(f.sendOf(sim), forged, 'rekey')).rejects.toMatchObject({
      code: 'TAG_PROGRAM_FAILED',
    });
    sim.reattach();
    const stored = await f.stored(sim);
    expect(bytesToHex(stored?.k0 as Uint8Array)).toBe(bytesToHex(before?.k0 as Uint8Array));
    expect((await f.rowsOf(sim)).some((r) => r.state === 'interrupted')).toBe(true);
    // The tag did take the new keys; the next hold resumes onto them and proves them.
    await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
    await f.expectKeysMatch(sim);
  });

  it('a relay that skipped ChangeKey 0 is resumed by the next honest hold, which then proves it', async () => {
    const sim = newSim(uidOf(8), 'end');
    await f.finish(sim, f.port(await f.authority()));
    const skip = (apdu: Uint8Array) =>
      apdu[1] === 0xc4 && apdu[5] === 0 ? Uint8Array.from([0x91, 0x00]) : null;
    await expect(
      programTag(recorded(sim, [], skip), f.port(await f.authority()), 'rekey'),
    ).rejects.toMatchObject({ code: 'TAG_PROGRAM_FAILED' });
    await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
    await f.expectKeysMatch(sim);
  });

  it('commits only after the proof: the stored K0 is the old one when the proof is asked for', async () => {
    const sim = newSim(uidOf(9));
    await f.finish(sim, f.port(await f.authority()));
    const before = await f.stored(sim);
    const port = f.port(await f.authority());
    const seen: string[] = [];
    const watched: typeof port = {
      ...port,
      async result(id, req) {
        const answer = await port.result(id, req);
        const stored = await f.stored(sim);
        seen.push(
          `${req.prove ? 'proved' : 'asked'}:${bytesToHex(stored?.k0 as Uint8Array) === bytesToHex(before?.k0 as Uint8Array) ? 'old' : 'new'}`,
        );
        return answer;
      },
    };
    await programTag(f.sendOf(sim), watched, 'rekey');
    expect(seen).toEqual(['asked:old', 'proved:new']);
    await f.expectKeysMatch(sim);
  });
});

const K2 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const K0 = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';

/** A supplier tag as imported: its own K0 and K2 under the keyset's meta key, K3 and K4 never given. */
function supplierSim(uid: Uint8Array, k0: string | null) {
  const sim = newSim(uid);
  sim.tag.keys[0] = k0 ? (hexToBytes(k0) as Uint8Array) : new Uint8Array(16);
  sim.tag.keys[1] = f.keyset.meta;
  sim.tag.keys[2] = hexToBytes(K2) as Uint8Array;
  return sim;
}

async function imported(uid: Uint8Array, k0: string | null) {
  const admin = await keysetAdmin(f.kit, f.o.org.id);
  const csv = k0
    ? `uid,key,k0\n${bytesToHex(uid)},${K2},${k0}`
    : `uid,key\n${bytesToHex(uid)},${K2}`;
  const out = await importTags(f.kit.ctx, admin, f.keyset.id, { csv, dryRun: false });
  expect(out).toMatchObject({ ok: 1, problems: [] });
}

describe('a supplier tag', () => {
  it('with its K0 is rekeyed: K0 and K2 are new, K1 stays, K3 and K4 are left alone', async () => {
    const uid = uidOf(5);
    await imported(uid, K0);
    const sim = supplierSim(uid, K0);
    await f.finish(sim, f.port(await f.authority()), 4, 'rekey');
    const now = hexKeys(sim);
    expect(now[0]).not.toBe(K0);
    expect(now[2]).not.toBe(K2);
    expect(now[1]).toBe(bytesToHex(f.keyset.meta));
    expect(now[3]).toBe('00'.repeat(16));
    expect(now[4]).toBe('00'.repeat(16));
    const stored = await f.stored(sim);
    expect(bytesToHex(stored?.k0 as Uint8Array)).toBe(now[0]);
    expect(bytesToHex(stored?.k2 as Uint8Array)).toBe(now[2]);
  });

  it('without its K0 is not rekeyable and the tag is untouched', async () => {
    const uid = uidOf(6);
    await imported(uid, null);
    const sim = supplierSim(uid, null);
    const keys = hexKeys(sim);
    await expect(
      programTag(f.sendOf(sim), f.port(await f.authority()), 'rekey'),
    ).rejects.toMatchObject({ code: 'TAG_NOT_REKEYABLE' });
    expect(hexKeys(sim)).toEqual(keys);
  });
});
