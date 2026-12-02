import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeScanStaff, setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { kit } from '../scan/act-test-fixtures.ts';
import { makeHelpSession } from '../scan/help-raise-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { held, helpRow, raiseAdmit, scanAs, setupAdmit, tpl } from './admit-test-fixtures.ts';

beforeAll(setupAdmit);

type Held = Awaited<ReturnType<typeof held>>;
const staffBind = async (h: Held) => {
  const boss = await kit.staff('desk');
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ? WHERE id = ?',
    [boss.id, now, boss.id, now, h.k.id],
  );
};
const redeem = (h: Held, handle: string, extra: string[] = []) =>
  kit.post(h.k.headers, '/kiosk/confirm', {
    handles: [handle, ...extra],
    approval: { requestId: h.id },
  });

describe('presence cancel (K-D18)', () => {
  it('a staff sign-in on the kiosk refuses the approved handle', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '482913' });
    const res = await kit.post(h.k.headers, '/staff', { pin: boss.pin });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await helpRow(h.id)).toMatchObject({ state: 'cancelled' });
    const again = await redeem(h, handle);
    expect(again.status, await again.clone().text()).toBe(200);
    expect(await again.json()).toEqual({ screen: 'see_desk' });
  });

  it('the staff-menu lookup refuses the approved handle', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    await staffBind(h);
    const res = await kit.post(h.k.headers, '/kiosk/staff/lookup', { q: 'Anna' });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await helpRow(h.id)).toMatchObject({ state: 'cancelled' });
    const again = await redeem(h, handle);
    expect(again.status, await again.clone().text()).toBe(200);
    expect(await again.json()).toEqual({ screen: 'see_desk' });
  });

  it('a guest lookup cancels the open request', async () => {
    const h = await held();
    await kit.post(h.k.headers, '/kiosk/lookup', { kind: 'email', value: 'x@example.com' });
    expect(await helpRow(h.id)).toMatchObject({ state: 'cancelled' });
  });

  it('a code entry cancels the open request', async () => {
    const h = await held();
    await kit.post(h.k.headers, '/kiosk/code', { code: 'ZZZZZZ' });
    expect(await helpRow(h.id)).toMatchObject({ state: 'cancelled' });
  });
});

describe('redeeming the admit handle', () => {
  it('is refused once the grant has lapsed', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    kit.clock.set(kit.clock.now() + 6 * 60_000);
    const res = await redeem(h, handle);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ screen: 'see_desk' });
    expect(await helpRow(h.id)).not.toMatchObject({ state: 'used' });
  });

  it('is refused when mixed with another handle', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    const res = await redeem(h, handle, [key()]);
    expect(await res.json()).toEqual({ screen: 'see_desk' });
    expect(await helpRow(h.id)).not.toMatchObject({ state: 'used' });
  });
});

describe('the kiosk_admit raise', () => {
  it('refuses a kiosk of another org', async () => {
    const h = await held();
    const org = await makeOrg(kit.fx);
    await setLimit(kit.env.DB, org.id, 'scanning.selfCheckIn', 1);
    const s = await makeHelpSession({ orgId: org.id });
    const other = await s.device('kiosk');
    await expectProblem(await raiseAdmit(other.headers, h.scanId), 409, 'HELP_NOT_NEEDED');
  });

  it('is refused for a device that is not a kiosk', async () => {
    const h = await held();
    const door = await h.s.device('scan');
    await expectProblem(await raiseAdmit(door.headers, h.scanId), 422, 'VALIDATION');
  });

  it('is refused when the scan cannot be overridden', async () => {
    const pass = await kit.scanPass(tpl, { firstName: 'Dee' });
    const s = await makeHelpSession({ staffRole: 'door', templateIds: [tpl] });
    const k = await s.device('kiosk');
    await run(kit.env.DB, "UPDATE passes SET status='voided' WHERE id=?", [pass.id]);
    const scanId = key();
    await scanAs(k.headers, pass, scanId);
    await expectProblem(await raiseAdmit(k.headers, scanId), 409, 'HELP_NOT_NEEDED');
  });

  it('refuses an act or an undo in the body', async () => {
    const h = await held();
    const act = {
      idempotencyKey: key(),
      clientTs: 0,
      actionId: 'auto',
      input: { passId: h.pass.id, method: 'nfc' },
    };
    for (const extra of [{ act }, { undo: { scanId: h.scanId } }]) {
      const res = await kit.post(h.k.headers, '/help', {
        topic: 'kiosk_admit',
        scanId: h.scanId,
        idempotencyKey: key(),
        ...extra,
      });
      await expectProblem(res, 422, 'VALIDATION');
    }
  });
});
