import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { setupReviewedParty } from './party-profile-test-fixtures.ts';

it('refuses the entire party if a ticket gains a required check before admission', async () => {
  const f = await setupReviewedParty(true);
  if (!f.extra) throw new Error('Missing guest ticket');
  const source = await first<{ terms_json: string; policy_id: string; family_id: string }>(
    f.db,
    'SELECT terms_json,policy_id,family_id FROM pass_profile_policies WHERE pass_id=?',
    [f.selection.passId],
  );
  if (!source) throw new Error('Missing policy');
  await run(
    f.db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
    family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',1,'when_added',?,?)`,
    [
      f.ctx.ids.id(),
      f.extra.paid.orgId,
      f.extra.paid.id,
      f.extra.paid.releaseId,
      source.policy_id,
      source.family_id,
      source.terms_json,
      f.ctx.clock.now(),
    ],
  );
  expect((await f.scan({ ...f.body, continuation: f.attempt })).status).not.toBe(200);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(
    await first(f.db, 'SELECT state FROM profile_review_attempts WHERE id=?', [f.attempt]),
  ).toEqual({ state: 'ready' });
  expect(
    await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [f.extra.reservation]),
  ).toEqual({ state: 'held' });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 0 });
});

it('opens a first-scan question and consumes its one-visit decision with the party', async () => {
  const f = await setupReviewedParty(false, 'first_scan');
  const result = await f.scan({ ...f.body, continuation: f.attempt });
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ admitted: 3, replay: false });
  expect(
    await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
  ).toEqual({ state: 'used' });
});

it('replays the protected party for the same single-event list session', async () => {
  const f = await setupReviewedParty(false, 'when_added', true);
  const firstResult = await f.scan({ ...f.body, continuation: f.attempt });
  expect(firstResult.status, await firstResult.clone().text()).toBe(200);
  const firstReceipt = await firstResult.json<{ receiptId: string }>();
  expect(await (await f.scan({ ...f.body, continuation: f.attempt })).json()).toMatchObject({
    receiptId: firstReceipt.receiptId,
    replay: true,
  });
});

it('leaves an unprotected party on its ordinary path', async () => {
  const f = await partyFixture();
  const approval = await f.confirm();
  const preflight = await f.kit.post(f.entry.headers, '/profile-checks', {
    input: { code: await f.kit.codeOf(f.selection.passId), method: 'camera' },
    actionId: 'check_in',
    idempotencyKey: f.selection.operationKey,
    partyApproval: approval.id,
  });
  expect(await preflight.json()).toEqual({ step: 'none' });
  const result = await f.redeem(approval.id);
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ admitted: 3, replay: false });
});
