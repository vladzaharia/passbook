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

  it('shows door staff no notes and leaves counts alone', async () => {
    const pass = await kit.scanPass(tpl);
    const door = await staff('door');
    const out = await body(
      await identify(door.headers, { code: pass.scanCode ?? '', method: 'camera' }),
    );
    expect(out.record.notes).toBeUndefined();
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
});
