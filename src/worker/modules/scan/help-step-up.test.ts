import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { badgePinMisses } from './repo-badge-pin-counters.ts';
import { codeOf, key } from './test-kit.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const PIN = '482913';
const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;

/** A requester and a badge-signed-in responder (Low) in one scanning session, with an approval raised. */
async function setup(approve: 'high' | 'top') {
  await f.policy('low');
  await f.setting('scan.levels.approve', approve);
  const { kit, db } = f;
  const t = await kit.scanTemplate('Step-up desk', { actions: [SET] });
  const requester = await f.device({ eventId: null, templateIds: [t] });
  const responder = await f.device({ eventId: null, templateIds: [t] });
  const sessionId = kit.fx.ids.id();
  await run(
    db,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ templateIds: [t] }), requester.id],
  );
  await run(
    db,
    "UPDATE scanning_sessions SET settings = json_set(settings, '$.staffSignIn', json('true')) WHERE id = ?",
    [sessionId],
  );
  for (const d of [requester, responder]) {
    await run(
      db,
      `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
       SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
      [sessionId, d.id],
    );
  }
  const asker = await f.person(PIN);
  await run(db, "UPDATE scan_staff SET role = 'door' WHERE id = ?", [asker.staffId]);
  expect((await f.badge(requester, asker.read)).status).toBe(200);
  const holder = await f.person(PIN);
  expect((await f.badge(responder, holder.read)).status).toBe(200);
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const raised = await f.post(requester, '/help', {
    kind: 'approval',
    topic: 'act',
    idempotencyKey: key(),
    act: {
      idempotencyKey: key(),
      input: codeOf(pass),
      clientTs: kit.clock.now(),
      actionId: 'tier',
      value: 'Gold',
    },
  });
  expect(raised.status, await raised.clone().text()).toBe(200);
  const { request } = await f.body<{ request: { id: string; version: number } }>(raised);
  const resolve = (stepUp?: unknown) =>
    f.post(responder, `/help/${request.id}/resolve`, {
      outcome: 'approved',
      version: request.version,
      idempotencyKey: key(),
      ...(stepUp ? { stepUp } : {}),
    });
  return { responder, holder, request, resolve };
}

describe('a networked approval below the level', () => {
  it('a bound badge holder gets APPROVAL_LEVEL with required, have and stepUp true', async () => {
    const { resolve } = await setup('high');
    const res = await resolve();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      code: 'APPROVAL_LEVEL',
      required: 'high',
      have: 'low',
      stepUp: true,
    });
  });

  it('succeeds in one call with a valid personal PIN step-up', async () => {
    const { resolve, request, responder } = await setup('high');
    const res = await resolve({ pin: PIN });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await f.body(res)).toMatchObject({ state: 'approved', decidedLevel: 'high' });
    expect((await f.bound(responder)).staff_step_level).toBe('high');
    expect(request.id).toBeTruthy();
  });

  it('refuses a wrong PIN and counts it against the PIN limiter', async () => {
    const { resolve, responder, holder } = await setup('high');
    const subject = { orgId: f.kit.org.id, scannerId: responder.id, staffId: holder.staffId };
    const before = await badgePinMisses(f.db, subject, f.kit.clock.now());
    const res = await resolve({ pin: '000000' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'PIN_INVALID' });
    const after = await badgePinMisses(f.db, subject, f.kit.clock.now());
    expect(JSON.stringify(after)).not.toBe(JSON.stringify(before));
    expect((await f.bound(responder)).staff_step_level).toBeNull();
  });

  it('a holder a step-up cannot lift gets stepUp false', async () => {
    const { resolve } = await setup('top');
    const res = await resolve({ pin: PIN });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      code: 'APPROVAL_LEVEL',
      required: 'top',
      stepUp: false,
    });
  });
});
