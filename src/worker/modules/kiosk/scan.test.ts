import { beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { setLimit } from '../../../../test/helpers/index.ts';
import { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { all, run } from '../../platform/db.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { codeOf, key, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { kioskSettings, pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let tpl: string;
let kiosk: Awaited<ReturnType<typeof pairKiosk>>;

const withCode = {
  entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
};
const scan = (
  pass: Awaited<ReturnType<ScanKit['scanPass']>>,
  extra = {},
  headers = kiosk.headers,
) => kit.post(headers, '', { ...codeOf(pass), ...extra });
const vias = (scannerId: string) =>
  all<{ via: string | null }>(kit.env.DB, 'SELECT via FROM scans WHERE scanner_id = ?', [
    scannerId,
  ]);

beforeEach(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  kiosk = await pairKiosk(kit, tpl, withCode);
});

describe('POST /scan as a kiosk', () => {
  it('answers a strict KioskView with the first name and no reason', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const res = await scan(pass);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ screen: 'welcome', greet: 'Anna', card: { band: 'in' } });
    expect(KioskViewSchema.safeParse(body).success).toBe(true);
    expect(KioskViewSchema.safeParse({ ...(body as object), reason: 'x' }).success).toBe(false);
    expect(JSON.stringify(body)).not.toContain(pass.id);
  });

  it('answers see_desk for a code that is not a pass', async () => {
    const res = await kit.post(kiosk.headers, '', { code: 'nope', method: 'camera' });
    expect(await res.json()).toEqual({ screen: 'see_desk', overridable: false });
  });

  it('gives a kiosk with a live Manager binding the same result as one without', async () => {
    const other = await pairKiosk(kit, tpl, withCode);
    const boss = await kit.staff('manager');
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ? WHERE id = ?',
      [boss.id, now, now, other.id],
    );
    const a = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const b = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const plain = await (await scan(a)).json();
    const bound = await (await scan(b, {}, other.headers)).json();
    expect(bound).toEqual(plain);
    const rows = await all<{ staff_id: string | null; actor_type: string }>(
      kit.env.DB,
      'SELECT staff_id, actor_type FROM scans WHERE scanner_id = ?',
      [other.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.staff_id).toBeNull();
  });

  it('replays a scanId with the same answer and no second write', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const scanId = kit.fx.ids.id();
    const first = await (await scan(pass, { scanId })).json();
    const again = await (await scan(pass, { scanId })).json();
    expect(again).toEqual(first);
    expect(await vias(kiosk.id)).toHaveLength(1);
  });

  it('refuses a body with a pass id or an extra field', async () => {
    const res = await kit.post(kiosk.headers, '', { passId: 'x', method: 'manual' });
    expect(res.status).toBe(422);
  });

  it('is refused with KIOSK_ONLY for a scan device and an admin, each with no scans row', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const door = await kit.scanner({ deviceRole: 'scan', templateIds: [tpl] });
    await expectProblem(await scan(pass, {}, door.headers), 403, 'KIOSK_ONLY');
    const scope = { orgId: kit.org.id, timeZone: 'UTC' };
    const asAdmin = (extra: object) =>
      kit.post(kit.admin(), '', { ...codeOf(pass), scope: { ...scope, ...extra } });
    await expectProblem(await asAdmin({}), 403, 'KIOSK_ONLY');
    await expectProblem(await asAdmin({ setupId: kiosk.id }), 403, 'SCAN_ADMIN_SETUP_REQUIRED');
    const rows = await all<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scans WHERE scanner_id IN (?, ?)',
      [door.id, kiosk.id],
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('leaves staff_seen_at alone on a kiosk with a live binding', async () => {
    const other = await pairKiosk(kit, tpl, withCode);
    const boss = await kit.staff('manager');
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `UPDATE scanners SET staff_id = ?1, staff_since = ?2, staff_seen_at = ?2, staff_confirmed_at = ?2, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?1),
         settings = json_set(settings, '$.staffSignIn', json('true')) WHERE id = ?3`,
      [boss.id, now, other.id],
    );
    const before = await all<{ staff_id: string | null; staff_seen_at: number | null }>(
      kit.env.DB,
      'SELECT staff_id, staff_seen_at FROM scanners WHERE id = ?',
      [other.id],
    );
    expect(before[0]).toEqual({ staff_id: boss.id, staff_seen_at: now });
    kit.clock.advance(15_000);
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    await scan(pass, {}, other.headers);
    const after = await all<{ staff_id: string | null; staff_seen_at: number | null }>(
      kit.env.DB,
      'SELECT staff_id, staff_seen_at FROM scanners WHERE id = ?',
      [other.id],
    );
    expect(after[0]).toEqual({ staff_id: boss.id, staff_seen_at: now });
  });

  it('gives a second kiosk with the same scanId a fresh scan', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const other = await pairKiosk(kit, tpl, withCode);
    const scanId = kit.fx.ids.id();
    await scan(pass, { scanId });
    const second = await (await scan(pass, { scanId }, other.headers)).json();
    expect(second).toMatchObject({ screen: 'welcome' });
    expect(await vias(other.id)).toHaveLength(1);
    expect(await vias(kiosk.id)).toHaveLength(1);
  });

  it('is refused while the kiosk is paused', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      kiosk.id,
    ]);
    const res = await scan(pass);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('KIOSK_PAUSED');
  });

  it('answers see_desk when the kiosk offers no pass entry', async () => {
    const off = await pairKiosk(kit, tpl, {
      ...kioskSettings(),
      entries: { pass: false, findMe: true, code: false, walkIn: false, leaving: true },
    });
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    expect(await (await scan(pass, {}, off.headers)).json()).toEqual({ screen: 'see_desk' });
  });
});

describe('POST /scan plan and direction', () => {
  const guest = () => kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
  const INOUT = { settings: { checkIn: { mode: 'in_out' as const } } };

  it('refuses a Live org that lost self check-in, and waives Test', async () => {
    const pass = await guest();
    await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 0);
    expect((await scan(pass)).status).toBe(403);
    expect(await vias(kiosk.id)).toHaveLength(0);
    const test = await pairKiosk(kit, tpl, withCode, { mode: 'test' });
    await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 0);
    expect((await scan(pass, {}, test.headers)).status).toBe(200);
  });

  it('refuses a leaving kiosk when the plan has no in/out, and never an in kiosk', async () => {
    const pass = await guest();
    const door = await pairKiosk(kit, tpl, { direction: 'in' });
    await setLimit(kit.env.DB, kit.org.id, 'scanning.rules', 0);
    expect((await scan(pass)).status).toBe(403);
    expect((await scan(pass, {}, door.headers)).status).toBe(200);
  });

  it('checks a guest in on an in kiosk', async () => {
    const door = await pairKiosk(kit, tpl, { direction: 'in' });
    expect(await (await scan(await guest(), {}, door.headers)).json()).toMatchObject({
      screen: 'welcome',
      card: { band: 'in' },
    });
  });

  it('checks a guest in then out on a both kiosk, with no direction sent', async () => {
    const pass = await guest();
    const both = await pairKiosk(kit, tpl, { direction: 'both' }, INOUT);
    expect(await (await scan(pass, {}, both.headers)).json()).toMatchObject({ screen: 'welcome' });
    kit.clock.advance(60_000);
    expect(await (await scan(pass, {}, both.headers)).json()).toMatchObject({
      screen: 'goodbye',
      card: { band: 'out' },
    });
  });

  it('checks an inside guest out on an out kiosk', async () => {
    const pass = await guest();
    const both = await pairKiosk(kit, tpl, { direction: 'both' }, INOUT);
    await scan(pass, {}, both.headers);
    kit.clock.advance(60_000);
    const exit = await pairKiosk(kit, tpl, { direction: 'out' }, INOUT);
    expect(await (await scan(pass, {}, exit.headers)).json()).toMatchObject({
      screen: 'goodbye',
      card: { band: 'out' },
    });
  });
});

describe('scans.via', () => {
  it('writes kiosk_scan for a scan', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    await scan(pass);
    expect(await vias(kiosk.id)).toEqual([{ via: 'kiosk_scan' }]);
  });

  it('writes kiosk_find from Find me and kiosk_code from a guest code', async () => {
    const find = await kit.scanPass(
      tpl,
      { plan: 'guest', firstName: 'Anna' },
      {
        holderEmail: 'anna@example.com',
      },
    );
    const lookup = (await (
      await kit.post(kiosk.headers, '/kiosk/lookup', { kind: 'email', value: 'anna@example.com' })
    ).json()) as { rows: { handle: string }[] };
    await kit.post(kiosk.headers, '/kiosk/confirm', { handles: [lookup.rows[0]?.handle] });
    const coded = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Bo' });
    const choose = (await (
      await kit.post(kiosk.headers, '/kiosk/code', { code: await guestCodeOf(kit.env, coded) })
    ).json()) as { rows: { handle: string }[] };
    await kit.post(kiosk.headers, '/kiosk/confirm', { handles: [choose.rows[0]?.handle] });
    expect(find.id).not.toBe(coded.id);
    expect((await vias(kiosk.id)).map((r) => r.via).sort()).toEqual(['kiosk_code', 'kiosk_find']);
  });

  it('leaves via empty for a staff scan', async () => {
    const door = await kit.scanner({ deviceRole: 'scan', templateIds: [tpl] });
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const res = await kit.post(door.headers, '/actions', {
      idempotencyKey: key(),
      input: codeOf(pass),
      clientTs: kit.clock.now(),
      actionId: 'auto',
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await vias(door.id)).toEqual([{ via: null }]);
  });
});
