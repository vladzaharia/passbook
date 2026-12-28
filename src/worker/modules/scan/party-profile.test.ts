import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { linkBeneficiary } from '../people/service-relationships.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { setupReviewedParty } from './party-profile-test-fixtures.ts';
import { RACE_GATE_WRITE } from './race-tags.ts';
import { key } from './test-kit.ts';

it.each([false, true])(
  'commits matched sponsor review and party atomically (mixed=%s)',
  async (mixed) => {
    const f = await setupReviewedParty(mixed);
    const step = await f.kit.post(f.entry.headers, '/profile-checks', f.preflight);
    expect(await step.json()).toEqual({ step: 'continue', continuation: f.attempt });
    const result = await f.scan({ ...f.body, continuation: f.attempt });
    expect(result.status, await result.clone().text()).toBe(200);
    const receipt = await result.json<{ receiptId: string }>();
    expect(receipt).toMatchObject({ admitted: 3, replay: false });
    expect(await (await f.scan({ ...f.body, continuation: f.attempt })).json()).toMatchObject({
      receiptId: receipt.receiptId,
      replay: true,
    });
    expect(
      (await f.scan({ ...f.body, input: { ...f.input, method: 'wedge' }, continuation: f.attempt }))
        .status,
    ).toBe(422);
    expect(await f.totals()).toMatchObject([{ committed: 3 }, { committed: 3 }]);
    expect(
      await first(f.db, 'SELECT state FROM profile_review_attempts WHERE id=?', [f.attempt]),
    ).toEqual({ state: 'used' });
    expect(
      await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
    ).toEqual({ state: 'used' });
    expect(
      await first(f.db, 'SELECT count(*) n FROM profile_observations WHERE scan_id=?', [
        receipt.receiptId,
      ]),
    ).toEqual({ n: 1 });
  },
);

it('cannot upgrade an ordinary review, spend a party review alone, or omit it', async () => {
  const f = await setupReviewedParty();
  const ordinary = await f.kit.post(f.entry.headers, '/actions', {
    ...f.preflight,
    partyApproval: undefined,
    continuation: f.attempt,
    clientTs: f.kit.clock.now(),
  });
  expect(ordinary.status).not.toBe(200);
  const forged = await f.kit.post(f.entry.headers, '/actions', {
    ...f.preflight,
    direction: 'in',
    continuation: f.attempt,
    clientTs: f.kit.clock.now(),
  });
  expect(forged.status).toBe(422);
  expect(
    (
      await f.kit.post(f.entry.headers, '/profile-checks', {
        ...f.preflight,
        idempotencyKey: key(),
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await f.kit.post(f.entry.headers, '/profile-checks', {
        ...f.preflight,
        input: { ...f.input, method: 'wedge' },
      })
    ).status,
  ).toBe(409);
  expect(
    (await f.scan({ ...f.body, input: { ...f.input, method: 'wedge' }, continuation: f.attempt }))
      .status,
  ).toBe(409);
  expect((await f.scan(f.body)).status).not.toBe(200);
  expect((await f.scan({ ...f.body, continuation: key() })).status).not.toBe(200);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(
    await first(f.db, 'SELECT state FROM profile_review_attempts WHERE id=?', [f.attempt]),
  ).toEqual({ state: 'ready' });
});

it('rolls back the entire reviewed party after capacity changes', async () => {
  const f = await setupReviewedParty(true);
  expect(await f.act((await f.pass()).id)).toMatchObject({ kind: 'ok' });
  expect((await f.scan({ ...f.body, continuation: f.attempt })).status).not.toBe(200);
  expect(await f.totals()).toMatchObject([{ committed: 1 }, { committed: 1 }]);
  expect(
    await first(f.db, 'SELECT state FROM profile_review_attempts WHERE id=?', [f.attempt]),
  ).toEqual({ state: 'ready' });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 0 });
  expect(
    await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [f.extra?.reservation]),
  ).toEqual({ state: 'held' });
});

it('does not upgrade a single-person review to a party', async () => {
  const f = await partyFixture(false, false, true);
  const approval = await f.confirm();
  const input = { code: await f.kit.codeOf(f.selection.passId), method: 'camera' };
  const body = { input, actionId: 'check_in', idempotencyKey: f.selection.operationKey };
  const single = await f.kit.post(f.entry.headers, '/profile-checks', body);
  expect(await single.json()).toMatchObject({ step: 'review' });
  const upgrade = await f.kit.post(f.entry.headers, '/profile-checks', {
    ...body,
    partyApproval: approval.id,
  });
  expect(upgrade.status).toBe(409);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
});

it('rolls back when the sponsor withdraws the exact request at commit', async () => {
  const f = await setupReviewedParty(true);
  const notice = await profileDecisionNotice(f.ctx, f.member.principal, f.request.id);
  const { result, fired } = await beforeBatch(
    f.kit.env,
    RACE_GATE_WRITE,
    () =>
      decideProfileRequest(
        f.ctx,
        f.member.principal,
        f.request.id,
        {
          operation: 'withdraw',
          expectedRevision: notice.revision,
          noticeDigest: notice.noticeDigest,
        },
        key(),
      ),
    () => f.scan({ ...f.body, continuation: f.attempt }),
  );
  expect(fired).toBe(true);
  expect(result.status).not.toBe(200);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(
    await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
  ).toEqual({ state: 'withdrawn' });
  expect(
    await first(f.db, 'SELECT closed FROM profile_view_outbox WHERE request_id=?', [f.request.id]),
  ).toEqual({ closed: 1 });
  expect(
    await first(f.db, 'SELECT state FROM profile_review_attempts WHERE id=?', [f.attempt]),
  ).toEqual({ state: 'ready' });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 0 });
  expect(
    await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [f.extra?.reservation]),
  ).toEqual({ state: 'held' });
});

it('does not invalidate the sponsor when a different pass declines the same family', async () => {
  const f = await setupReviewedParty();
  const source = await first<{
    template_id: string;
    terms_json: string;
    policy_id: string;
    family_id: string;
  }>(
    f.db,
    `SELECT pass.template_id, pin.terms_json, pin.policy_id, pin.family_id
     FROM passes pass JOIN pass_profile_policies pin ON pin.pass_id=pass.id WHERE pass.id=?`,
    [f.selection.passId],
  );
  if (!source) throw new Error('Missing policy');
  const other = await f.kit.scanPass(
    source.template_id,
    {},
    { mode: 'test', holderEmail: f.member.owner.primary_email },
  );
  await run(
    f.db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
    family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',1,'when_added',?,?)`,
    [
      f.ctx.ids.id(),
      other.orgId,
      other.id,
      other.releaseId,
      source.policy_id,
      source.family_id,
      source.terms_json,
      f.ctx.clock.now(),
    ],
  );
  await linkBeneficiary(
    f.ctx,
    f.member.principal,
    other.id,
    {
      mode: 'test',
      ownerGeneration: other.ownerGeneration,
      expectedUserId: f.member.owner.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const otherRequest = await first<{ id: string }>(
    f.db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [other.id],
  );
  if (!otherRequest) throw new Error('Missing other request');
  const notice = await profileDecisionNotice(f.ctx, f.member.principal, otherRequest.id);
  const { result, fired } = await beforeBatch(
    f.kit.env,
    RACE_GATE_WRITE,
    () =>
      decideProfileRequest(
        f.ctx,
        f.member.principal,
        otherRequest.id,
        {
          operation: 'decline',
          expectedRevision: notice.revision,
          noticeDigest: notice.noticeDigest,
        },
        key(),
      ),
    () => f.scan({ ...f.body, continuation: f.attempt }),
  );
  expect(fired).toBe(true);
  expect(result.status, await result.clone().text()).toBe(200);
  const receipt = await result.json<{ receiptId: string }>();
  expect(receipt).toMatchObject({ admitted: 3, replay: false });
  expect(await (await f.scan({ ...f.body, continuation: f.attempt })).json()).toMatchObject({
    receiptId: receipt.receiptId,
    replay: true,
  });
  expect(
    await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [otherRequest.id]),
  ).toEqual({ state: 'declined' });
});

it('does not replay a party receipt after the sponsor account session is revoked', async () => {
  const f = await setupReviewedParty();
  const result = await f.scan({ ...f.body, continuation: f.attempt });
  expect(result.status, await result.clone().text()).toBe(200);
  await run(
    f.db,
    `UPDATE sessions SET revoked_at=? WHERE id_hash=(
    SELECT session_id_hash FROM admission_preselections WHERE id=?)`,
    [f.ctx.clock.now(), f.approval.id],
  );
  expect((await f.scan({ ...f.body, continuation: f.attempt })).status).toBe(409);
  expect(await f.totals()).toMatchObject([{ committed: 3 }, { committed: 3 }]);
});
