import { describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { auditsOf, boundKiosk, codeFrom, menuKit, send } from './staff-menu-test-fixtures.ts';

const m = menuKit();

const _spent = async (id: string) =>
  (
    await all<{ count: number }>(
      m().kit.env.DB,
      "SELECT SUM(count) AS count FROM counters WHERE key LIKE ? AND key LIKE 'scan:pinonly:%'",
      [`%kiosk:${id}`],
    )
  )[0]?.count ?? 0;

describe('Unpair', () => {
  it('revokes the token, keeps the row a kiosk, and the next call is a 401 that says unpaired', async () => {
    const { staff, k } = await boundKiosk(m(), 'manager');
    const res = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    expect([res.status, await res.json()]).toEqual([200, { unpaired: true }]);
    const row = (
      await all<{ device_role: string; revoked_at: number | null; revoked_reason: string | null }>(
        m().kit.env.DB,
        'SELECT device_role, revoked_at, revoked_reason FROM scanners WHERE id = ?',
        [k.id],
      )
    )[0];
    expect(row?.device_role).toBe('kiosk');
    expect(row?.revoked_at).not.toBeNull();
    expect(row?.revoked_reason).toBe('unpaired');
    const next = await send(m(), 'GET', '/kiosk/config', k.headers);
    expect(next.status).toBe(401);
    expect(await next.json()).toMatchObject({ reason: 'unpaired' });
    const [audit] = await auditsOf(m(), 'scan.kiosk.unpair');
    expect(audit?.actor_id).toBe(k.id);
  });

  it('refuses a wrong PIN and stays paired', async () => {
    const { k } = await boundKiosk(m(), 'manager');
    const res = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: '999999' });
    expect([res.status, await codeFrom(res)]).toEqual([400, 'PIN_INVALID']);
    expect((await send(m(), 'GET', '/kiosk/config', k.headers)).status).not.toBe(401);
  });

  it('a Manager with no personal PIN is told so and spends no attempt', async () => {
    const { staff, k } = await boundKiosk(m(), 'manager', {}, {}, false);
    const res = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    const body = (await res.json()) as { code: string; detail: string };
    expect([res.status, body.code, body.detail]).toEqual([
      409,
      'BADGE_PIN_NOT_SET',
      'Set a personal PIN first',
    ]);
    const tries = await all<{ count: number }>(
      m().kit.env.DB,
      "SELECT count FROM counters WHERE key LIKE '%pin%' AND key LIKE ?",
      [`%${staff.id}%`],
    );
    expect(tries.reduce((n, r) => n + r.count, 0)).toBe(0);
  });

  it('locks after repeated wrong PINs', async () => {
    const { staff, k } = await boundKiosk(m(), 'manager');
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < 12; i++)
      codes.push(
        await codeFrom(await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: '999999' })),
      );
    expect(codes).toContain('PIN_LOCKED');
    expect(
      (await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin })).status,
    ).toBe(429);
  });

  it('needs the exit role', async () => {
    const { staff, k } = await boundKiosk(m(), 'door', { kioskExitRole: 'manager' });
    const res = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    expect([res.status, await codeFrom(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
  });

  it('is for a Manager whatever the exit role says', async () => {
    const { staff, k } = await boundKiosk(m(), 'desk', { kioskExitRole: 'desk' });
    const res = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    expect([res.status, await codeFrom(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
    expect((await send(m(), 'GET', '/kiosk/config', k.headers)).status).not.toBe(401);
  });

  it('a Manager needs the fresh PIN, and the right one unpairs', async () => {
    const { staff, k } = await boundKiosk(m(), 'manager', { kioskExitRole: 'desk' });
    const wrong = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: '999999' });
    expect([wrong.status, await codeFrom(wrong)]).toEqual([400, 'PIN_INVALID']);
    const right = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    expect(right.status).toBe(200);
  });

  it('does not touch a kiosk of another org or a scanner of the same org', async () => {
    const { staff, k } = await boundKiosk(m(), 'manager');
    const other = await boundKiosk(m(), 'manager');
    const plain = await m().kit.scanner({ templateIds: [m().templateId] });
    await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    const rows = await all<{ id: string; revoked_at: number | null }>(
      m().kit.env.DB,
      'SELECT id, revoked_at FROM scanners WHERE id IN (?, ?)',
      [other.k.id, plain.id],
    );
    expect(rows.every((r) => r.revoked_at === null)).toBe(true);
  });

  it('a guest cannot reach it', async () => {
    const staff = await m().kit.staff('desk');
    const k = await pairKiosk(m().kit, m().templateId, {}, { settings: { staffSignIn: true } });
    await run(m().kit.env.DB, 'SELECT 1');
    const res = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    expect([res.status, await codeFrom(res)]).toEqual([403, 'STAFF_REQUIRED']);
  });
});
