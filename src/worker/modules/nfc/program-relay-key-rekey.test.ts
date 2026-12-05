import { beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { sunKeyset } from '../scan/sun-test-fixtures.ts';
import { programTag } from './ntag424/sim/program.ts';
import { httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
vi.mock('./program-relay.ts', async (orig) => {
  const m = await orig<typeof import('./program-relay.ts')>();
  return { ...m, scannerProgramAuthority: vi.fn(m.scannerProgramAuthority) };
});

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness();
});

async function keyed() {
  const sim = h.sim();
  await h.f.finish(sim, h.f.port(await h.f.authority()));
  return sim;
}

describe('a station key rekeys a keyed tag', () => {
  it('bound to the tag keyset: end to end through the prove step', async () => {
    const sim = await keyed();
    const station = await h.key(['nfc:program']);
    const port = httpPort((p, b) => h.call(station.headers, p, b), { transport: 'usb' });
    await programTag(h.f.sendOf(sim), port, 'rekey');
    expect(sim.tag.versions).toEqual([129, 129, 129, 129, 129]);
    await h.f.expectKeysMatch(sim);
  });

  it('bound to another keyset: refused with KEYSET_NOT_PROGRAMMABLE, tag untouched', async () => {
    const sim = await keyed();
    const other = await sunKeyset(h.f.kit, h.f.kit.org.id, { perTag: true });
    await run(h.f.kit.env.DB, 'UPDATE nfc_tag_keysets SET programmable = 1 WHERE id = ?', [
      other.id,
    ]);
    const station = await h.key(['nfc:program'], {}, other.id);
    const before = await h.programCount();
    const r = await h.call(station.headers, '/tag-programs', await h.hello(sim, 'usb', 'rekey'));
    expect(r.status, await r.clone().text()).toBe(409);
    expect((await h.problem(r)).code).toBe('KEYSET_NOT_PROGRAMMABLE');
    expect(await h.programCount()).toBe(before);
    expect(sim.tag.versions).toEqual([1, 1, 1, 1, 1]);
  });
});
