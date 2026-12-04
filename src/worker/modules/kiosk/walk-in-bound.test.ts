import { beforeAll, expect, it } from 'vitest';
import { makeScanStaff, setLimit } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { CHECK_IN, kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  tpl = await kit.scanTemplate('Walk-in', { actions: [CHECK_IN] });
});

it('a Manager bound to the kiosk does not stop a walk-in, and the scan carries no staff', async () => {
  await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
  const kiosk = await pairKiosk(kit, tpl, {
    entries: { pass: true, findMe: true, code: false, walkIn: true, leaving: true },
    walkIn: {
      templateId: tpl,
      fields: [
        { key: 'firstName', required: true },
        { key: 'lastName', required: true },
        { key: 'email', required: true },
      ],
      agreementIds: [],
      emailHost: false,
      handoff: 'qr',
    },
  });
  await run(
    kit.env.DB,
    "UPDATE scanners SET settings = json_set(settings, '$.roleWithoutSignIn', 'door', '$.staffSignIn', json('true')) WHERE id = ?",
    [kiosk.id],
  );
  const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'manager', pin: '482911' });
  // A Manager cannot sign in by PIN alone on a kiosk, so the live binding is written as a badge sign-in leaves it.
  await run(
    kit.env.DB,
    `UPDATE scanners SET staff_id = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?),
       staff_seen_at = ?, staff_since = ?, updated_at = updated_at + 1 WHERE id = ?`,
    [boss.id, boss.id, kit.clock.now(), kit.clock.now(), kiosk.id],
  );
  const seen = async () =>
    (
      await all<{ s: number | null }>(
        kit.env.DB,
        'SELECT staff_seen_at AS s FROM scanners WHERE id = ?',
        [kiosk.id],
      )
    )[0]?.s;
  const before = await seen();
  kit.clock.advance(5_000);
  const res = await kit.post(kiosk.headers, '/kiosk/walk-in', {
    details: { firstName: 'Zelda', lastName: 'Quartermain', email: 'zelda.q@example.com' },
    acceptances: [],
    idempotencyKey: 'bound-key-1',
  });
  expect(res.status, await res.clone().text()).toBe(200);
  expect(await res.json()).toMatchObject({ screen: 'welcome' });
  const rows = await all<{ staff_id: string | null; actor_type: string; actor_id: string }>(
    kit.env.DB,
    'SELECT staff_id, actor_type, actor_id FROM scans WHERE scanner_id = ?',
    [kiosk.id],
  );
  expect(rows).toEqual([{ staff_id: null, actor_type: 'scanner', actor_id: kiosk.id }]);
  expect(await seen()).toBe(before);
});
