import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, TEST_NOW } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { act, kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { readMark } from './repo-rolling-marks.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const staff = () =>
  kit.scanner({ templateIds: [tpl], settings: { identify: 'allowed', roleWithoutSignIn: 'door' } });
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
const checkIn = (headers: Record<string, string>, passId: string, identifyId: string, over = {}) =>
  act(headers, { passId, method: 'manual' }, { origin: { identifyId }, ...over });

describe('an act bound to its identify', () => {
  it('checks in the identified pass and marks the identify used by that scan', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const id = (await identify(s.headers, pass.scanCode ?? '')).id;
    const res = await json(await checkIn(s.headers, pass.id, id));
    expect(res.kind).toBe('ok');
    const used = await first<{ used_scan_id: string }>(
      kit.env.DB,
      'SELECT used_scan_id FROM scan_identifies WHERE id = ?',
      [id],
    );
    expect(used?.used_scan_id).toBe(res.scanId);
    const scan = await first<{ identify_id: string }>(
      kit.env.DB,
      'SELECT identify_id FROM scans WHERE id = ?',
      [res.scanId],
    );
    expect(scan?.identify_id).toBe(id);
  });

  it('refuses a used identify, and replays the first answer for the same key', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const id = (await identify(s.headers, pass.scanCode ?? '')).id;
    const k = key();
    const first_ = await json(await checkIn(s.headers, pass.id, id, { idempotencyKey: k }));
    const replay = await json(await checkIn(s.headers, pass.id, id, { idempotencyKey: k }));
    expect(replay.scanId).toBe(first_.scanId);
    const again = await checkIn(s.headers, pass.id, id);
    expect(again.status).toBe(409);
    expect((await json(again)).code).toBe('IDENTIFY_ORIGIN');
  });

  it('refuses a stale identify', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const id = (await identify(s.headers, pass.scanCode ?? '')).id;
    kit.clock.set(TEST_NOW + 121_000);
    const res = await checkIn(s.headers, pass.id, id);
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('IDENTIFY_ORIGIN');
  });

  it("refuses another device's identify", async () => {
    const pass = await kit.scanPass(tpl);
    const a = await staff();
    const b = await staff();
    const id = (await identify(a.headers, pass.scanCode ?? '')).id;
    const res = await checkIn(b.headers, pass.id, id);
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('IDENTIFY_ORIGIN');
  });

  it("refuses another org's identify", async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const id = (await identify(s.headers, pass.scanCode ?? '')).id;
    await run(kit.env.DB, 'UPDATE scan_identifies SET org_id = ? WHERE id = ?', [
      (await makeOrg(kit.fx)).id,
      id,
    ]);
    const res = await checkIn(s.headers, pass.id, id);
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('IDENTIFY_ORIGIN');
  });

  it('refuses an identify of another pass, an unknown one and a code input', async () => {
    const pass = await kit.scanPass(tpl);
    const other = await kit.scanPass(tpl);
    const s = await staff();
    const id = (await identify(s.headers, pass.scanCode ?? '')).id;
    expect((await checkIn(s.headers, other.id, id)).status).toBe(409);
    expect((await checkIn(s.headers, pass.id, 'no-such-identify')).status).toBe(409);
    const byCode = await act(
      s.headers,
      { code: pass.scanCode ?? '', method: 'camera' },
      { origin: { identifyId: id } },
    );
    expect(byCode.status).toBe(422);
  });

  it('refuses an identify that did not find a pass', async () => {
    const s = await staff();
    const miss = await identify(s.headers, 'nope-nothing-here');
    const pass = await kit.scanPass(tpl);
    expect((await checkIn(s.headers, pass.id, miss.id)).status).toBe(409);
  });

  it('leaves a bare passId act without an origin as it was', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const res = await json(await act(s.headers, { passId: pass.id, method: 'manual' }));
    expect(res.kind).toBe('ok');
  });

  it('raises the mark of a rolling identify once, at the stored step', async () => {
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const s = await staff();
    const code = await rolling.code('G', kit.clock.now());
    const out = await identify(s.headers, code);
    expect(out.outcome).toBe('identified');
    const step = rolling.stepAt('G', kit.clock.now());
    const res = await json(await checkIn(s.headers, pass.id, out.id));
    expect(res.kind).toBe('ok');
    expect(await readMark(kit.env.DB, pass.id, 'G')).toEqual(step);
    const again = await checkIn(s.headers, pass.id, out.id);
    expect(again.status).toBe(409);
    expect(await readMark(kit.env.DB, pass.id, 'G')).toEqual(step);
  });
});
