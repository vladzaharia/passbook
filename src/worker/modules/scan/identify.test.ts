import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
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
});
