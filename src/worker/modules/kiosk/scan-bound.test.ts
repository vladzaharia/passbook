import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN, kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { codeOf } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let tpl: string;
let pins = 0;
let kiosk: Awaited<ReturnType<typeof pairKiosk>>;

const entries = { pass: true, findMe: true, code: true, walkIn: false, leaving: true };
type Row = {
  staff_id: string | null;
  actor_type: string;
  actor_id: string;
  state: string;
};
const rowsOf = (id: string) =>
  all<Row>(
    kit.env.DB,
    'SELECT staff_id, actor_type, actor_id, state FROM scans WHERE scanner_id = ?',
    [id],
  );
const seenAt = async (id: string) =>
  (
    await all<{ staff_seen_at: number | null }>(
      kit.env.DB,
      'SELECT staff_seen_at FROM scanners WHERE id = ?',
      [id],
    )
  )[0]?.staff_seen_at;

beforeAll(async () => {
  await setupActionFixture();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
});
beforeEach(async () => {
  kiosk = await pairKiosk(kit, tpl, { entries });
});

const signIn = async (role: 'manager' | 'desk' = 'desk') => {
  await run(
    kit.env.DB,
    "UPDATE scanners SET settings = json_set(settings, '$.staffSignIn', json('true')) WHERE id = ?",
    [kiosk.id],
  );
  pins += 1;
  const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role, pin: `48291${pins}` });
  const res = await kit.post(kiosk.headers, '/staff', { pin: boss.pin });
  expect(res.status, await res.clone().text()).toBe(200);
  return boss;
};

describe('a guest scan on a kiosk with a live staff binding (K-D4)', () => {
  it('acts as the device with no staff, and leaves staff_seen_at alone', async () => {
    const boss = await signIn();
    const seen = await seenAt(kiosk.id);
    kit.clock.advance(5_000);
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const res = await kit.post(kiosk.headers, '', codeOf(pass));
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Anna', card: { band: 'in' } });
    const rows = await rowsOf(kiosk.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      staff_id: null,
      actor_type: 'scanner',
      actor_id: kiosk.id,
      state: 'done',
    });
    expect(rows[0]?.staff_id).not.toBe(boss.id);
    expect(await seenAt(kiosk.id)).toBe(seen);
  });

  it('keeps a signed-in Manager out of a door kiosk guest scan', async () => {
    await run(
      kit.env.DB,
      "UPDATE scanners SET settings = json_set(settings, '$.roleWithoutSignIn', 'door', '$.staffSignIn', json('true')) WHERE id = ?",
      [kiosk.id],
    );
    pins += 1;
    const boss = await makeScanStaff(kit.fx, {
      orgId: kit.org.id,
      role: 'manager',
      pin: `48291${pins}`,
    });
    // A Manager cannot sign in by PIN alone on a kiosk, so the live binding is written as a badge sign-in leaves it.
    await run(
      kit.env.DB,
      `UPDATE scanners SET staff_id = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?),
         staff_seen_at = ?, staff_since = ?, updated_at = updated_at + 1 WHERE id = ?`,
      [boss.id, boss.id, kit.clock.now(), kit.clock.now(), kiosk.id],
    );
    const seen = await seenAt(kiosk.id);
    kit.clock.advance(5_000);
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const res = await kit.post(kiosk.headers, '', codeOf(pass));
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Anna', card: { band: 'in' } });
    const rows = await rowsOf(kiosk.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ staff_id: null, actor_type: 'scanner', actor_id: kiosk.id });
    expect(await seenAt(kiosk.id)).toBe(seen);
    const audits = await all<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ?',
      [boss.id],
    );
    expect(audits[0]?.n).toBe(0);
  });

  it('does the same on a warm guard cache', async () => {
    await signIn();
    const first = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const second = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Bea' });
    await kit.post(kiosk.headers, '', codeOf(first));
    kit.clock.advance(2_000);
    const res = await kit.post(kiosk.headers, '', codeOf(second));
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Bea', card: { band: 'in' } });
    const rows = await rowsOf(kiosk.id);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.staff_id === null)).toBe(true);
  });

  it('still welcomes once the binding has expired', async () => {
    await signIn();
    kit.clock.advance(6 * 60_000);
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const res = await kit.post(kiosk.headers, '', codeOf(pass));
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Anna', card: { band: 'in' } });
    expect((await rowsOf(kiosk.id))[0]?.staff_id).toBeNull();
  });

  it('confirms a Find me handle with no staff on the row', async () => {
    await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' }, { holderEmail: 'a@example.com' });
    await signIn();
    const view = (await (
      await kit.post(kiosk.headers, '/kiosk/lookup', { kind: 'email', value: 'a@example.com' })
    ).json()) as { rows?: { handle: string }[] };
    const handle = view.rows?.[0]?.handle ?? '';
    expect(handle).not.toBe('');
    const res = await kit.post(kiosk.headers, '/kiosk/confirm', { handles: [handle] });
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Anna' });
    expect((await rowsOf(kiosk.id)).every((r) => r.staff_id === null)).toBe(true);
  });

  it('confirms a guest code handle with no staff on the row', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    await signIn();
    const view = (await (
      await kit.post(kiosk.headers, '/kiosk/code', { code: await guestCodeOf(kit.env, pass) })
    ).json()) as { rows?: { handle: string }[] };
    const handle = view.rows?.[0]?.handle ?? '';
    expect(handle).not.toBe('');
    const res = await kit.post(kiosk.headers, '/kiosk/confirm', { handles: [handle] });
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Anna' });
    expect((await rowsOf(kiosk.id)).every((r) => r.staff_id === null)).toBe(true);
  });
});
