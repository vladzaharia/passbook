import { expect, it } from 'vitest';

import { all, run } from '../../platform/db.ts';
import { practicePrintCodes } from './practice-kit.ts';
import { headers, liveSession, staffMember, sync } from './practice-test-fixtures.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';
import { key } from './test-kit.ts';

setupPairingAuthorityFixture();

it('a queued offline read of a printed code aliases to the reader own pass', async () => {
  const live = await liveSession();
  const { body: view } = await sync(await headers(), live);
  // The mirror logs its offline mode at creation (+1 ms): a read dated before that is judged under Stop, so
  // the clock moves on first and the queued read is dated after it.
  await run(
    kit.env.DB,
    `UPDATE scanning_sessions SET settings=json_set(settings,'$.staffSignIn',json('true'),'$.whenOffline','list') WHERE id=?`,
    [view.testSessionId],
  );
  kit.clock.advance(60_000);
  const printed =
    (await practicePrintCodes(kit.ctx, kit.org.id, live, null)).find((c) => c.personaId === 'p1')
      ?.scanCode ?? '';
  const staffId = await staffMember('Queued');
  const device = await kit.scanner({ mode: 'test', staffId, settings: { staffSignIn: true } });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [view.testSessionId, device.id],
  );
  const queued = {
    idempotencyKey: key(),
    code: printed,
    method: 'camera',
    clientTs: kit.clock.now(),
  };
  const res = await kit.post(device.headers, '/batch', { items: [queued] });
  expect(res.status).toBe(200);
  const [only] = ((await res.json()) as { items: { outcome: { kind: string } }[] }).items;
  expect(only?.outcome.kind).toBe('ok');
  const own = await all<{ pass_id: string; slot: number }>(
    kit.env.DB,
    `SELECT pass_id,slot FROM scan_practice_passes WHERE live_session_id=? AND persona_id='p1' AND staff_id=?`,
    [live, staffId],
  );
  expect(own).toHaveLength(1);
  const scanned = await all<{ pass_id: string }>(
    kit.env.DB,
    'SELECT pass_id FROM scans WHERE session_id=? AND staff_id=?',
    [view.testSessionId, staffId],
  );
  expect(scanned.map((s) => s.pass_id)).toEqual([own[0]?.pass_id]);
});
