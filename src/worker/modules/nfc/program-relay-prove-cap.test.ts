import { beforeAll, describe, expect, it, vi } from 'vitest';
import { first } from '../../platform/db.ts';
import { programTag } from './ntag424/sim/program.ts';
import { HttpRefusal, httpPort } from './program-relay-http-test-fixtures.ts';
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

const rowOf = (id: string) =>
  first<{ state: string; error_code: string | null }>(
    h.db(),
    'SELECT state, error_code FROM nfc_tag_programs WHERE id = ?',
    [id],
  );

describe('a rekey result without the proof it owes', () => {
  it('is re-asked a few times, then the hold ends interrupted with the keys kept', async () => {
    const sim = await keyed();
    const key = await h.key();
    const real = httpPort((p, b) => h.call(key.headers, p, b), { transport: 'usb' });
    let id = '';
    let answers = 0;
    let refusal: unknown;
    const port = {
      ...real,
      start: async (req: Parameters<typeof real.start>[0]) => {
        const s = await real.start(req);
        id = s.id;
        return s;
      },
      result: async (rid: string, req: Parameters<typeof real.result>[1]) => {
        for (let i = 0; i < 10 && !refusal; i++) {
          try {
            const r = (await real.result(rid, req)) as { next?: string };
            if (r.next === 'reauth') answers++;
          } catch (e) {
            refusal = e;
          }
        }
        throw refusal;
      },
    };
    await expect(programTag(h.f.sendOf(sim), port, 'rekey')).rejects.toBeInstanceOf(HttpRefusal);
    expect(answers).toBe(3);
    expect((refusal as HttpRefusal).code).toBe('TAG_PROGRAM_FAILED');
    const row = await rowOf(id);
    expect(row).toMatchObject({ state: 'interrupted', error_code: 'TAG_PROGRAM_FAILED' });
  });

  it('still commits after one reauth and a good proof', async () => {
    const sim = await keyed();
    const key = await h.key();
    const port = httpPort((p, b) => h.call(key.headers, p, b), { transport: 'usb' });
    await programTag(h.f.sendOf(sim), port, 'rekey');
    await h.f.expectKeysMatch(sim);
  });
});
