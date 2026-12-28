import { expect, it } from 'vitest';
import type { ScanAction } from '../../../passkit/types.ts';
import { PartyResultSchema } from '../../../shared/contracts/scan-parties.ts';
import { first } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { setupReviewedParty } from './party-profile-test-fixtures.ts';
import { key } from './test-kit.ts';

const enter: ScanAction = { id: 'enter', kind: 'check_in', label: 'Let in', repeat: 'daily' };
const guest: ScanAction = { id: 'guest_in', kind: 'take', label: 'Guest in', input: 'balance' };

it('records the member check-in and replays the same reviewed party without spending a value action', async () => {
  const f = await setupReviewedParty(false, 'when_added', true, { actions: [enter, guest] });
  expect(
    await first(
      f.db,
      'SELECT action_id, source_action_id FROM profile_review_attempts WHERE id=?',
      [f.attempt],
    ),
  ).toEqual({
    action_id: 'enter',
    source_action_id: 'check_in',
  });
  const body = { ...f.body, continuation: f.attempt };
  const result = await f.scan(body);
  expect(result.status, await result.clone().text()).toBe(200);
  const receipt = PartyResultSchema.parse(await result.json());
  expect(receipt).toMatchObject({
    admitted: 3,
    replay: false,
    counts: { event: { arrived: 3, inside: 3 } },
  });
  const replay = PartyResultSchema.parse(await (await f.scan(body)).json());
  expect(replay).toEqual({ ...receipt, replay: true, counts: null });
  expect((await f.scan({ ...body, input: { ...f.input, method: 'wedge' } })).status).toBe(422);
  expect(
    await first(f.db, 'SELECT action_id, action_kind FROM scans WHERE id=?', [receipt.receiptId]),
  ).toEqual({
    action_id: 'enter',
    action_kind: 'check_in',
  });
  expect(await f.totals()).toMatchObject([{ committed: 3 }, { committed: 3 }]);
});

it.each([
  { label: 'two admissions', second: { ...enter, id: 'other', label: 'Other entrance' } },
  { label: 'a value action named check_in', second: { ...guest, id: 'check_in' } },
])('declines $label before claiming the key, preserving solo actions', async ({ second }) => {
  const f = await partyFixture(true, false, false, 'when_added', true, {
    scan: { actions: [enter, second] },
  });
  const approval = await f.confirm();
  expect((await f.redeem(approval.id)).status).toBe(409);
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM scans WHERE idempotency_key=?', [
      f.selection.operationKey,
    ]),
  ).toEqual({ n: 0 });
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  const solo = await f.kit.post(f.entry.headers, '/actions', {
    idempotencyKey: key(),
    input: { code: await f.kit.codeOf(f.selection.passId), method: 'camera' },
    actionId: 'enter',
    clientTs: f.ctx.clock.now(),
  });
  expect(await solo.json()).toMatchObject({ kind: 'ok' });
  expect(await f.totals()).toMatchObject([{ committed: 1 }, { committed: 1 }]);
});
