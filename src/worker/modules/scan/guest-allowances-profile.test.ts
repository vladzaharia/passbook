import { expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { setupReviewedParty } from './party-profile-test-fixtures.ts';

it('provisions a protected Test member through the console and admits the reviewed mixed party', async () => {
  const f = await setupReviewedParty(true);
  if (!f.extra) throw new Error('Missing guest ticket');
  expect(
    await first(f.db, 'SELECT profile_required FROM passes WHERE id=?', [f.selection.passId]),
  ).toEqual({ profile_required: 1 });
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  const result = await f.scan({ ...f.body, continuation: f.attempt });
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ admitted: 3, replay: false });
  expect(await f.totals()).toMatchObject([{ committed: 3 }, { committed: 3 }]);
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 1 });
  expect(
    await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [f.extra.reservation]),
  ).toEqual({ state: 'used' });
});
