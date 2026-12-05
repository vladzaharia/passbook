import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { sunKeyset } from '../scan/sun-test-fixtures.ts';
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

const rows = () => all(h.db(), 'SELECT * FROM nfc_tag_programs ORDER BY id');

describe('a station key bound to keyset A and an open row of keyset B', () => {
  it('cannot resume or continue it: every call is refused and the row is unchanged', async () => {
    const other = await sunKeyset(h.f.kit, h.f.kit.org.id, { perTag: true });
    await run(h.db(), 'UPDATE nfc_tag_keysets SET programmable = 1 WHERE id = ?', [other.id]);
    const sim = h.sim();
    const orgKey = await h.key();
    const opened = await h.call(orgKey.headers, '/tag-programs', {
      ...(await h.hello(sim, 'usb')),
      keysetId: other.id,
    });
    expect(opened.status, await opened.clone().text()).toBe(200);
    const id = ((await opened.json()) as { id: string }).id;
    expect((await rows()).find((r) => (r as { id: string }).id === id)).toMatchObject({
      keyset_id: other.id,
      state: 'started',
    });
    const before = await rows();

    const station = await h.key(['nfc:program']);
    const resumed = await h.call(station.headers, '/tag-programs', await h.hello(sim, 'usb'));
    expect(resumed.status).toBe(409);
    expect((await h.problem(resumed)).code).toBe('KEYSET_NOT_PROGRAMMABLE');
    const body = { responses: ['00'] };
    for (const step of ['auth', 'reauth', 'probe']) {
      const r = await h.call(station.headers, `/tag-programs/${id}/${step}`, body);
      expect(r.status, step).toBeGreaterThanOrEqual(400);
    }
    const result = await h.call(station.headers, `/tag-programs/${id}/result`, {
      ...body,
      readback: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: 'https://x.test' } },
    });
    expect(result.status).toBeGreaterThanOrEqual(400);
    expect(await rows()).toEqual(before);
  });
});
