import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, TEST_NOW } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { IDEMPOTENCY_TTL_MS } from '../../platform/idempotency.ts';
import { act, kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { readMark } from './repo-rolling-marks.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const identify = (headers: Record<string, string>, input: unknown, over = {}) =>
  kit.post(headers, '/identify', {
    idempotencyKey: key(),
    input,
    clientTs: kit.clock.now(),
    via: 'scan',
    ...over,
  });
const body = async (res: Response) => (await res.json()) as Record<string, any>;
const staff = (role: 'door' | 'desk' | 'manager' = 'door') =>
  kit.scanner({
    templateIds: [tpl],
    settings: { identify: 'allowed', roleWithoutSignIn: role },
  });
const first_ = <T>(id: string) =>
  first<T>(kit.env.DB, 'SELECT input_hash FROM scan_identifies WHERE id = ?', [id]);
const count = async (sql: string) => (await first<{ n: number }>(kit.env.DB, sql, []))?.n ?? 0;

describe('POST /scan/identify', () => {
  it('names the holder and writes only the ledger row', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const scans = await count('SELECT COUNT(*) n FROM scans');
    const res = await identify(s.headers, { code: pass.scanCode ?? '', method: 'camera' });
    expect(res.status).toBe(200);
    const out = await body(res);
    expect(out.outcome).toBe('identified');
    expect(out.record.passes[0].passId).toBe(pass.id);
    expect(await count('SELECT COUNT(*) n FROM scans')).toBe(scans);
    const rows = await all<{ outcome: string; pass_id: string; via: string }>(
      kit.env.DB,
      'SELECT outcome, pass_id, via FROM scan_identifies WHERE pass_id = ?',
      [pass.id],
    );
    expect(rows).toEqual([{ outcome: 'identified', pass_id: pass.id, via: 'scan' }]);
  });

  it('is refused when neither the device nor the staff may identify', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await kit.scanner({ templateIds: [tpl], settings: { identify: 'off' } });
    const res = await identify(s.headers, { code: pass.scanCode ?? '', method: 'camera' });
    expect(res.status).toBe(403);
    expect((await body(res)).code).toBe('IDENTIFY_NOT_ALLOWED');
  });

  it.each(['kiosk', 'customer', 'monitor'] as const)('refuses a %s device', async (role) => {
    const pass = await kit.scanPass(tpl);
    const s = await kit.scanner({ templateIds: [tpl], settings: { identify: 'allowed' } });
    await run(kit.env.DB, 'UPDATE scanners SET device_role = ? WHERE id = ?', [role, s.id]);
    const res = await identify(s.headers, { code: pass.scanCode ?? '', method: 'camera' });
    expect(res.status).toBe(403);
  });

  it('answers not_found for an unknown code and records it', async () => {
    const s = await staff();
    const res = await identify(s.headers, { code: 'nope-nothing-here', method: 'camera' });
    const out = await body(res);
    expect(out.outcome).toBe('not_found');
    expect(out.record).toBeUndefined();
    const row = await first<{ pass_id: string | null }>(
      kit.env.DB,
      'SELECT pass_id FROM scan_identifies WHERE id = ?',
      [out.id],
    );
    expect(row?.pass_id).toBeNull();
  });

  it('replays the first answer for the same key', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const k = key();
    const input = { code: pass.scanCode ?? '', method: 'camera' };
    const a = await body(await identify(s.headers, input, { idempotencyKey: k }));
    kit.clock.set(TEST_NOW + 5_000);
    const b = await body(await identify(s.headers, input, { idempotencyKey: k }));
    expect(b.id).toBe(a.id);
    expect(b.at).toBe(a.at);
    expect(await count(`SELECT COUNT(*) n FROM scan_identifies WHERE pass_id = '${pass.id}'`)).toBe(
      1,
    );
  });

  it('refuses a key reused with another code, and answers a retry from the stored row', async () => {
    const a = await kit.scanPass(tpl);
    const b = await kit.scanPass(tpl);
    const s = await staff();
    const k = key();
    const firstRes = await body(
      await identify(
        s.headers,
        { code: a.scanCode ?? '', method: 'camera' },
        { idempotencyKey: k },
      ),
    );
    const clash = await identify(
      s.headers,
      { code: b.scanCode ?? '', method: 'camera' },
      { idempotencyKey: k },
    );
    expect(clash.status).toBe(409);
    expect((await body(clash)).code).toBe('IDENTIFY_KEY_REUSED');
    const via = await identify(
      s.headers,
      { code: a.scanCode ?? '', method: 'camera' },
      { idempotencyKey: k, via: 'lookup' },
    );
    expect(via.status).toBe(409);
    const again = await body(
      await identify(
        s.headers,
        { code: a.scanCode ?? '', method: 'camera' },
        { idempotencyKey: k },
      ),
    );
    expect(again.id).toBe(firstRes.id);
    expect(again.record.passes[0].passId).toBe(a.id);
    expect(await count(`SELECT COUNT(*) n FROM scan_identifies WHERE pass_id = '${b.id}'`)).toBe(0);
    const hashed = await first_<{ input_hash: string }>(firstRes.id as string);
    expect(hashed?.input_hash).not.toContain(a.scanCode ?? 'x');
  });

  it('refuses helpRequestId until it is stored', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const res = await identify(
      s.headers,
      { code: pass.scanCode ?? '', method: 'camera' },
      { via: 'help', helpRequestId: key() },
    );
    expect(res.status).toBe(400);
    expect((await body(res)).code).toBe('VALIDATION');
  });

  it('refuses a static code that stands for a rolling pass without naming it', async () => {
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass, 600);
    const s = await staff();
    const out = await body(
      await identify(s.headers, { code: pass.scanCode ?? '', method: 'camera' }),
    );
    expect(out.outcome).toBe('refused');
    expect(out.reason).toBe('rolling_static');
    expect(JSON.stringify(out)).not.toContain(pass.id);
  });

  it('verifies a live rolling code without raising its mark, so the same code still checks in', async () => {
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const s = await staff();
    const now = kit.clock.now();
    const code = await rolling.code('G', now);
    const before = await readMark(kit.env.DB, pass.id, 'G');
    const out = await body(await identify(s.headers, { code, method: 'camera' }));
    expect(out.outcome).toBe('identified');
    expect(out.record.passes[0].rolling).toEqual({ fresh: true });
    expect(await readMark(kit.env.DB, pass.id, 'G')).toEqual(before);
    const checkedIn = await act(s.headers, { code, method: 'camera' });
    expect(checkedIn.status).toBe(200);
  });

  it('checks the same live code in after the look-up, raising the mark once', async () => {
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const s = await staff();
    const code = await rolling.code('G', kit.clock.now());
    const out = await body(await identify(s.headers, { code, method: 'camera' }));
    expect(out.outcome).toBe('identified');
    const step = rolling.stepAt('G', kit.clock.now());
    expect(await readMark(kit.env.DB, pass.id, 'G')).not.toBe(step);
    const res = await act(s.headers, { code, method: 'camera' });
    expect(res.status).toBe(200);
    expect(((await body(res)) as { kind: string }).kind).toBe('ok');
    expect(await readMark(kit.env.DB, pass.id, 'G')).toEqual(step);
    const second = await body(await act(s.headers, { code, method: 'camera' }));
    expect(second.kind).not.toBe('ok');
    expect(await readMark(kit.env.DB, pass.id, 'G')).toEqual(step);
  });

  it('answers code_expired for a stale code of a known handle, not_found for an unknown one', async () => {
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const s = await staff();
    const stale = await rolling.code('G', kit.clock.now() - 40 * 600_000);
    const expired = await body(await identify(s.headers, { code: stale, method: 'camera' }));
    expect(expired.outcome).toBe('refused');
    expect(expired.reason).toBe('code_expired');
    expect(expired.record).toBeUndefined();
    const live = await rolling.code('G', kit.clock.now());
    const unknown = live.replace(rolling.handle, 'A'.repeat(rolling.handle.length));
    const out = await body(await identify(s.headers, { code: unknown, method: 'camera' }));
    expect(out.outcome).toBe('not_found');
  });

  it('scopes a key by org and mode: the same actor and key elsewhere is neither read nor a conflict', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await staff();
    const other = await makeOrg(kit.fx);
    const k = key();
    await run(
      kit.env.DB,
      `INSERT INTO scan_identifies (id, org_id, mode, actor_key, outcome, reason, via, idempotency_key, at, input_hash)
       VALUES ('foreign-row', ?, 'live', ?, 'not_found', 'not_found', 'scan', ?, ?, 'another-input')`,
      [other.id, `s:${s.id}`, k, kit.clock.now()],
    );
    const res = await identify(
      s.headers,
      { code: pass.scanCode ?? '', method: 'camera' },
      { idempotencyKey: k },
    );
    expect(res.status).toBe(200);
    const out = await body(res);
    expect(out.id).not.toBe('foreign-row');
    expect(out.outcome).toBe('identified');
    expect(
      await count(`SELECT COUNT(*) n FROM scan_identifies WHERE idempotency_key = '${k}'`),
    ).toBe(2);
  });

  it('replays a key only inside the idempotency window; past it the input is fresh', async () => {
    const a = await kit.scanPass(tpl);
    const b = await kit.scanPass(tpl);
    const s = await staff();
    const k = key();
    const input = (p: { scanCode?: string | null }) => ({
      code: p.scanCode ?? '',
      method: 'camera',
    });
    const one = await body(await identify(s.headers, input(a), { idempotencyKey: k }));
    kit.clock.set(TEST_NOW + IDEMPOTENCY_TTL_MS - 1);
    const inside = await body(await identify(s.headers, input(a), { idempotencyKey: k }));
    expect(inside.id).toBe(one.id);
    kit.clock.set(TEST_NOW + IDEMPOTENCY_TTL_MS + 1);
    const past = await identify(s.headers, input(b), { idempotencyKey: k });
    expect(past.status).toBe(200);
    const fresh = await body(past);
    expect(fresh.id).not.toBe(one.id);
    expect(fresh.record.passes[0].passId).toBe(b.id);
    expect(
      await count(
        `SELECT COUNT(*) n FROM scan_identifies WHERE id IN ('${one.id}', '${fresh.id}')`,
      ),
    ).toBe(2);
    const holders = await all<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM scan_identifies WHERE idempotency_key = ?',
      [k],
    );
    expect(holders.map((r) => r.id)).toEqual([fresh.id]);
    const again = await body(await identify(s.headers, input(b), { idempotencyKey: k }));
    expect(again.id).toBe(fresh.id);
  });

  it('counts a stale code of a known handle as one miss, as an unknown one is', async () => {
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const s = await staff();
    const misses = async () =>
      (
        await first<{ n: number }>(
          kit.env.DB,
          'SELECT COALESCE(SUM(count), 0) n FROM counters WHERE key LIKE ?',
          [`%s:${s.id}%`],
        )
      )?.n ?? 0;
    const before = await misses();
    const stale = await rolling.code('G', kit.clock.now() - 40 * 600_000);
    const expired = await body(await identify(s.headers, { code: stale, method: 'camera' }));
    expect(expired.reason).toBe('code_expired');
    expect(await misses()).toBe(before + 1);
    const live = await rolling.code('G', kit.clock.now());
    const unknown = live.replace(rolling.handle, 'A'.repeat(rolling.handle.length));
    const out = await body(await identify(s.headers, { code: unknown, method: 'camera' }));
    expect(out.outcome).toBe('not_found');
    expect(await misses()).toBe(before + 2);
  });
});
