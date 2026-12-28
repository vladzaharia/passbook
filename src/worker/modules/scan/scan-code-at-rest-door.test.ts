import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { rosterHash } from '../../../web/scan/offline/hash.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { SCAN_CODE_SENTINEL, scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';
import { key } from './test-kit.ts';

const STATES = [
  ['redact off', { redact: false }],
  ['switches on', { redact: true }],
] as const;

beforeAll(setupActionFixture);
afterEach(() => {
  setAtRest();
  kit.clock.set(TEST_NOW);
});

const lookup = async (headers: Record<string, string>, q: string) =>
  JSON.stringify(await (await kit.post(headers, '/lookup', { q })).json());

describe.each(STATES)('the door with %s', (_name, state) => {
  it('resolves a pass by its own code, typed loosely, and by no stored form of it', async () => {
    setAtRest(state);
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const code = pass.scanCode ?? '';
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const loose = `${code.slice(0, 4)} ${code.slice(4, 8).toLowerCase()}-${code.slice(8)}`;
    const read = async (typed: string) =>
      (await (
        await kit.post(door.headers, '/resolve', {
          idempotencyKey: key(),
          input: { code: typed, method: 'manual' },
          clientTs: kit.clock.now(),
        })
      ).json()) as { kind: string };
    expect((await read(loose)).kind).toBe('ready');
    expect((await out(await act(door.headers, { code, method: 'manual' }))).kind).toBe('ok');
    const roster = await rosterHash(code);
    const digest = await sha256Hex(code);
    for (const stored of [digest, roster, await scanCodeDigest(code)]) {
      if (stored === code) continue;
      expect(await out(await act(door.headers, { code: stored, method: 'manual' }))).toMatchObject({
        kind: 'refused',
        reason: 'not_found',
      });
      const res = await kit.post(door.headers, '/resolve', {
        idempotencyKey: key(),
        input: { code: stored, method: 'manual' },
        clientTs: kit.clock.now(),
      });
      expect(await res.json()).toMatchObject({ kind: 'refused', reason: 'not_found' });
      expect(await lookup(door.headers, stored)).not.toContain(pass.id);
    }
  });

  it('keeps roster entries equal to the code hash the door computes', async () => {
    setAtRest(state);
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const hashes = (await rosterOf(door.headers)).entries.map((e) => e.h);
    expect(hashes).toContain(await rosterHash(pass.scanCode ?? ''));
  });

  it('refuses an offline item that carries a hash in place of the code', async () => {
    setAtRest(state);
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const roster = await rosterHash(pass.scanCode ?? '');
    const digest = await sha256Hex(pass.scanCode ?? '');
    const tag = { sealed: 'AAAA', entryHash: roster };
    expect((await batch(door.headers, [item('t:-', { tag })])).status).toBe(422);
    const items = [
      item(pass.scanCode ?? ''),
      item(roster),
      item(digest),
      item('t:-', { method: 'nfc', door: 'listed', tag }),
    ];
    const body = await batchOf(await batch(door.headers, items));
    expect(body.items).toHaveLength(items.length);
    expect(body.items[0]?.outcome).toMatchObject({ kind: 'ok' });
    expect(body.items[3]).toMatchObject({ conflict: true, tag: { disposition: 'rejected' } });
    for (const entry of body.items.slice(1))
      expect(entry.outcome).toMatchObject({ kind: 'refused', reason: 'not_found' });
  });

  it('shows neither the code nor the sentinel in the display, history or projections', async () => {
    setAtRest(state);
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl] });
    const code = pass.scanCode ?? '';
    const first = await out(await act(door.headers, { code, method: 'manual' }));
    const second = await out(await act(door.headers, { code, method: 'manual' }));
    const text = JSON.stringify([first, second, await lookup(door.headers, code)]);
    expect(text).not.toContain(SCAN_CODE_SENTINEL);
    expect(text).not.toContain(await sha256Hex(code));
    expect(text).not.toContain(code);
  });
});
