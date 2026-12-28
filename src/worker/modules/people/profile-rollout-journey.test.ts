import { expect, it } from 'vitest';
import { ProfileDecisionNoticeSchema } from '../../../shared/contracts/profile-decision.ts';
import { ProfileAttachmentStateSchema } from '../../../shared/contracts/profile-sharing.ts';
import { ProfileSharingListSchema } from '../../../shared/contracts/profile-sharing-inbox.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { hashOf, LIST } from '../scan/offline-test-fixtures.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key, ORIGIN } from '../scan/test-kit.ts';
import { recoverProfileFirstUse } from './jobs.ts';
import { profileOwner } from './profile-test-fixtures.ts';

async function journey(timing: 'addition' | 'receipt' | 'required') {
  const f = await fixture(true, true, {}, undefined, { askAt: 'first_scan' });
  const { ctx, kit, db, tpl, scanner } = f;
  const account = f.owner;
  const outsider = await profileOwner(ctx);
  const expectedUserId = account.owner.id;
  const issued = await kit.scanPass(
    tpl,
    {},
    { mode: 'test', holderEmail: account.owner.primary_email },
  );
  const pass = timing === 'required' ? f.pass : issued;
  expect(issued.ownerUserId).toBe(expectedUserId);
  const app = createApp({
    clock: ctx.clock,
    stores: { ...denyAllStores, sessions: createSessionStore(ctx.env, ctx.clock) },
  });
  const consoleApp = createApp({ clock: ctx.clock, stores: kit.fake.stores });
  const send = (headers: Record<string, string>, path: string, body?: object, admin = false) =>
    (admin ? consoleApp : app).request(
      `${ORIGIN}/api/v1/${path}`,
      {
        method: body ? 'POST' : 'GET',
        headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': key() },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      ctx.env,
    );
  const admin = (path: string, body?: object, mode: 'live' | 'test' = 'test') =>
    send(kit.fake.admin({ mode }), path, body, true);
  const holder = (path: string, body?: object) => send(account.headers, `me/profile/${path}`, body);
  const ok = async (r: Response, status = 200) => {
    expect(r.status, await r.clone().text()).toBe(status);
    return r.json();
  };
  await ok(await holder(`passes/${issued.id}/test-enrollment`, { expectedUserId, optIn: true }));
  await ok(
    await holder(`passes/${issued.id}/beneficiaries`, {
      mode: 'test',
      expectedUserId,
      beneficiarySlot: 'self',
      ownerGeneration: issued.ownerGeneration,
    }),
  );
  const policy = {
    ...sharingPolicyFixture,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
    recipient: 'Test Day Club',
    ...(timing === 'receipt'
      ? {
          purpose: 'visit_receipt',
          audienceId: 'beneficiary',
          audience: 'Beneficiary',
          channel: 'email_delivery',
          outputs: ['email'],
          assurance: 'endpoint',
          allowedRequired: [false],
          allowedAskAt: ['first_scan'],
        }
      : {}),
  };
  const approval = `templates/profile-policies?orgId=${pass.orgId}`;
  expect((await admin(approval, policy, 'live')).status).toBe(403);
  await ok(await admin(approval, policy), 201);
  const pin = `passes/${issued.id}/profile-policies`;
  const { expectedOwnerGeneration, expectedPolicyEpoch } = ProfileAttachmentStateSchema.parse(
    await ok(await admin(pin)),
  );
  const check = {
    policyId: policy.policyId,
    policyVersion: 1,
    required: timing === 'required',
    askAt: timing === 'addition' ? 'when_added' : 'first_scan',
  };
  const attachment = await admin(pin, { expectedOwnerGeneration, expectedPolicyEpoch, check });
  if (timing === 'required') expect(attachment.status).toBe(409);
  else await ok(attachment, 201);
  const list = async () =>
    ProfileSharingListSchema.parse(await ok(await holder(`sharing?passId=${pass.id}`))).items;
  const [item] = await list();
  if (!item) throw new Error('No sharing request');
  const path = `sharing/${item.requestId}`;
  expect((await send(outsider.headers, `me/profile/${path}`)).status).toBe(404);
  const notice = async () => ProfileDecisionNoticeSchema.parse(await ok(await holder(path)));
  const decide = async (operation: 'accept' | 'decline' | 'withdraw') => {
    const { revision, noticeDigest } = await notice();
    return ok(await holder(path, { expectedRevision: revision, noticeDigest, operation }));
  };
  const body = {
    idempotencyKey: key(),
    actionId: 'check_in',
    input: { code: await kit.codeOf(pass.id), method: 'camera' },
  };
  const scan = () => kit.post(scanner.headers, '/actions', { ...body, clientTs: ctx.clock.now() });
  const preflight = async () =>
    ProfilePreflightResultSchema.parse(
      await ok(await kit.post(scanner.headers, '/profile-checks', body)),
    );
  const site = await first<{ session_id: string }>(
    db,
    'SELECT session_id FROM scanning_devices WHERE scanner_id=?',
    [scanner.id],
  );
  if (!site) throw new Error('Missing session');
  kit.env.PROFILE_TEST_ORG_IDS = pass.orgId;
  kit.env.PROFILE_TEST_SESSION_IDS = site.session_id;
  const disable = () => {
    kit.env.PROFILE_PROMPTS_ENABLED = '0';
    kit.env.PROFILE_VIEWS_ENABLED = '0';
    kit.env.PROFILE_DELIVERY_ENABLED = '0';
  };
  return {
    ...f,
    pass,
    holder,
    expectedUserId,
    item,
    path,
    list,
    notice,
    decide,
    scan,
    body,
    preflight,
    attach: async () => {
      const path = `passes/${pass.id}/profile-policies`;
      const state = ProfileAttachmentStateSchema.parse(await ok(await admin(path)));
      return admin(path, {
        expectedOwnerGeneration: state.expectedOwnerGeneration,
        expectedPolicyEpoch: state.expectedPolicyEpoch,
        check: { ...check, required: false },
      });
    },
    disable,
    ok,
  };
}

it.each(['approved', 'waiting'] as const)(
  'protects an existing required %s review from optional attachment',
  async (state) => {
    const f = await journey('required');
    if (state === 'approved') await f.decide('accept');
    const before = await f.preflight();
    expect(before.step).toBe(state === 'approved' ? 'wait' : 'review');
    const result = await f.attach();
    expect(result.status, await result.clone().text()).toBe(409);
    expect(await f.preflight()).toEqual(before);
    expect(await f.list()).toHaveLength(1);
  },
);

it.each(['addition', 'required'] as const)(
  'does not change a hidden Test profile after rollout closes (%s)',
  async (timing) => {
    const f = await journey(timing);
    const { revision, sample, state } = await f.notice();
    expect(state).toBe(timing === 'addition' ? 'pending' : 'upcoming');
    if (!sample) throw new Error('Missing sample');
    const change = () =>
      f.holder(`${f.path}/sample`, {
        expectedRevision: revision,
        sampleRevision: sample.revision,
        expectedUserId: f.expectedUserId,
      });
    const { env } = f.kit;
    env.PROFILE_PROMPTS_ENABLED = '0';
    expect((await change()).status).toBe(404);
    env.PROFILE_PROMPTS_ENABLED = '1';
    expect((await f.notice()).sample?.revision).toBe(sample.revision);
    env.PROFILE_TEST_ORG_IDS = f.ctx.ids.id();
    expect((await change()).status).toBe(404);
    env.PROFILE_TEST_ORG_IDS = f.pass.orgId;
    expect((await f.notice()).sample?.revision).toBe(sample.revision);
  },
);

it('permits holder correction and withdrawal at addition after switching off all Test surfaces', async () => {
  const f = await journey('addition');
  expect(f.item).toMatchObject({ state: 'pending', askAt: 'when_added', required: false });
  expect(await f.decide('accept')).toMatchObject({ state: 'approved' });
  f.disable();
  const { revision, sample } = await f.notice();
  if (!sample) throw new Error('Missing sample');
  const update = await f.holder(`${f.path}/sample`, {
    expectedRevision: revision,
    sampleRevision: sample.revision,
    expectedUserId: f.expectedUserId,
  });
  expect(await f.ok(update)).toMatchObject({ sample: { revision: sample.revision + 1 } });
  expect(await f.decide('withdraw')).toMatchObject({ state: 'withdrawn' });
  expect(await f.list()).toMatchObject([{ state: 'withdrawn' }]);
  expect(await f.ok(await f.scan())).toMatchObject({ kind: 'ok' });
});

it('offers a private receipt on the first successful scan and cancels it after the holder declines', async () => {
  const f = await journey('receipt');
  expect(f.item).toMatchObject({ state: 'upcoming', askAt: 'first_scan', required: false });
  expect(await f.ok(await f.scan())).toMatchObject({ kind: 'ok', receiptOffer: true });
  expect(await f.list()).toMatchObject([{ state: 'pending' }]);
  expect(await f.decide('decline')).toMatchObject({ state: 'declined' });
  f.disable();
  expect(await f.ok(await f.scan())).toMatchObject({ replay: true });
  f.kit.env.PROFILE_DELIVERY_ENABLED = '1';
  await recoverProfileFirstUse(
    createJobContext(f.kit.env, 'profile.first_use', { clock: f.kit.clock }),
  );
  expect(
    await first(f.db, 'SELECT id FROM profile_deliveries WHERE request_id=?', [f.item.requestId]),
  ).toBeNull();
});

it('keeps the first-scan requirement after a private refusal and a complete Test rollback', async () => {
  const f = await journey('required');
  const step = await f.preflight();
  if (step.step !== 'review') throw new Error('Missing review');
  const { attemptId } = step.request;
  const other = await f.device();
  const view = () =>
    f.kit.post(other.headers, `/profile-checks/${attemptId}/view`, { operation: 'open' });
  expect(await f.ok(await view())).toEqual({ step: 'desk' });
  expect(await f.decide('decline')).toMatchObject({ state: 'declined' });
  f.disable();
  expect(await f.preflight()).toEqual({ step: 'desk' });
  expect((await f.scan()).status).toBe(409);
  const offline = await f.kit.scanner({ templateIds: [f.tpl], mode: 'test', settings: LIST });
  const read = await f.kit.get(offline.headers, '/roster');
  const roster = await read.json<{ entries: { h: string }[] }>();
  expect(roster.entries.map((entry) => entry.h)).not.toContain(await hashOf(f.body.input.code));
  const batch = await f.kit.post(offline.headers, '/batch', {
    items: [
      {
        ...f.body.input,
        idempotencyKey: key(),
        door: 'unverified',
        clientTs: f.ctx.clock.now(),
      },
    ],
  });
  expect(await f.ok(batch)).toMatchObject({
    items: [{ conflict: true, outcome: { kind: 'refused', card: null, scanId: null } }],
  });
  expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
  expect(
    await first(f.db, 'SELECT id FROM profile_access_events WHERE pass_id=?', [f.pass.id]),
  ).toBeNull();
});
