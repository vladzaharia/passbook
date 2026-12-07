import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { act, CHECK_IN, kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { readMark } from './repo-rolling-marks.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const json = async (res: Response) => (await res.json()) as Record<string, any>;
const identify = async (headers: Record<string, string>, code: string) =>
  json(
    await kit.post(headers, '/identify', {
      idempotencyKey: key(),
      input: { code, method: 'camera' },
      clientTs: kit.clock.now(),
      via: 'scan',
    }),
  );
const picked = (passId: string) => ({ passId, method: 'manual' as const });
const used = (id: string) =>
  first<{ used_scan_id: string | null }>(
    kit.env.DB,
    'SELECT used_scan_id FROM scan_identifies WHERE id = ?',
    [id],
  );

describe('an act bound to its identify: group, value, pick rule, seed', () => {
  it('binds the scanned member of a bundle and refuses an identify of another pass', async () => {
    const door = await kit.scanner({
      templateIds: [tpl],
      settings: { identify: 'allowed', roleWithoutSignIn: 'door' },
    });
    const [a, b] = [await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const bundle = kit.fx.ids.id();
    await run(
      kit.env.DB,
      `INSERT INTO bundles (id, org_id, mode, name, token, created_at) VALUES (?, ?, 'live', 'Family', ?, ?)`,
      [bundle, kit.org.id, `h1:${kit.fx.ids.token()}`, kit.clock.now()],
    );
    for (const [i, p] of [a, b].entries())
      await run(
        kit.env.DB,
        'INSERT INTO bundle_passes (bundle_id, pass_id, position) VALUES (?, ?, ?)',
        [bundle, p.id, i],
      );
    const idB = (await identify(door.headers, b.scanCode ?? '')).id;
    const wrong = await act(door.headers, picked(a.id), {
      group: 'bundle',
      origin: { identifyId: idB },
    });
    expect(wrong.status).toBe(409);
    expect((await json(wrong)).code).toBe('IDENTIFY_ORIGIN');
    const idA = (await identify(door.headers, a.scanCode ?? '')).id;
    const res = await json(
      await act(door.headers, picked(a.id), { group: 'bundle', origin: { identifyId: idA } }),
    );
    expect(res.group).toMatchObject({ total: 2, done: 2 });
    expect((await used(idA))?.used_scan_id).toBeTruthy();
    expect((await used(idB))?.used_scan_id).toBeNull();
  });

  it('refuses an origin whose chosen action is a value action', async () => {
    const add = {
      id: 'add',
      label: 'Add',
      kind: 'add',
      input: 'balance',
      repeat: 'always',
      amount: 1,
    } as const;
    const t = await kit.scanTemplate('Origin value', { actions: [add] } as never);
    const s = await kit.scanner({
      templateIds: [t],
      settings: { identify: 'allowed', roleWithoutSignIn: 'desk' },
    });
    const pass = await kit.scanPass(t);
    const id = (await identify(s.headers, pass.scanCode ?? '')).id;
    const res = await act(s.headers, picked(pass.id), { origin: { identifyId: id } });
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('IDENTIFY_ORIGIN');
    expect((await used(id))?.used_scan_id).toBeNull();
  });

  it('lets a bound origin check in where lookup is off, and keeps the pick rule for a bare pass', async () => {
    const t = await kit.scanTemplate('Origin no lookup', { actions: [CHECK_IN] });
    const s = await kit.scanner({
      templateIds: [t],
      settings: { identify: 'allowed', roleWithoutSignIn: 'desk', lookup: false },
    });
    const pass = await kit.scanPass(t);
    const bare = await act(s.headers, picked(pass.id));
    expect(bare.status).toBe(403);
    const id = (await identify(s.headers, pass.scanCode ?? '')).id;
    expect(
      (await json(await act(s.headers, picked(pass.id), { origin: { identifyId: id } }))).kind,
    ).toBe('ok');
    const stale = await act(s.headers, picked(pass.id), {
      origin: { identifyId: kit.fx.ids.id() },
    });
    expect(stale.status).toBe(409);
  });

  it('voids a rolling origin when the pass was re-seeded after the identify', async () => {
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const s = await kit.scanner({
      templateIds: [tpl],
      settings: { identify: 'allowed', roleWithoutSignIn: 'door' },
    });
    const out = await identify(s.headers, await rolling.code('G', kit.clock.now()));
    expect(out.outcome).toBe('identified');
    await run(kit.env.DB, 'UPDATE pass_rolling SET handle_ref = ? WHERE pass_id = ?', [
      'h1:reseeded',
      pass.id,
    ]);
    const res = await act(s.headers, picked(pass.id), { origin: { identifyId: out.id } });
    expect(res.status).toBe(409);
    expect(await readMark(kit.env.DB, pass.id, 'G')).toBeNull();
    expect((await used(out.id))?.used_scan_id).toBeNull();
  });

  it('spends the step once when two check-ins race on one rolling identify', async () => {
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const s = await kit.scanner({
      templateIds: [tpl],
      settings: { identify: 'allowed', roleWithoutSignIn: 'door' },
    });
    const out = await identify(s.headers, await rolling.code('G', kit.clock.now()));
    const step = rolling.stepAt('G', kit.clock.now());
    const both = await Promise.all([
      act(s.headers, picked(pass.id), { origin: { identifyId: out.id } }),
      act(s.headers, picked(pass.id), { origin: { identifyId: out.id } }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await readMark(kit.env.DB, pass.id, 'G')).toEqual(step);
  });
});
