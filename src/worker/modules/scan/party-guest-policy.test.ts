import { expect, it } from 'vitest';
import type { CheckInPolicy } from '../../../shared/contracts/check-in.ts';
import { createApp } from '../../app.ts';
import { first } from '../../platform/db.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { setupReviewedParty } from './party-profile-test-fixtures.ts';
import { RACE_GATE_WRITE, RACE_SCAN_CLAIM } from './race-tags.ts';
import { ORIGIN } from './test-kit.ts';

type Fixture = Awaited<ReturnType<typeof partyFixture>>;

async function setRules({ kit }: Fixture, passId: string, rules: CheckInPolicy) {
  const app = createApp({ stores: kit.fake.stores, clock: kit.clock });
  const response = await app.request(
    `${ORIGIN}/api/v1/passes/${passId}/check-in`,
    {
      method: 'PUT',
      headers: { ...kit.fake.admin({ mode: 'test' }), 'content-type': 'application/json' },
      body: JSON.stringify({ rules }),
    },
    kit.env,
  );
  expect(response.status, await response.clone().text()).toBe(200);
}

it.each([
  { reason: 'not_yet_valid', rules: (now: number) => ({ validFrom: now + 60_000 }) },
  { reason: 'ended', rules: (now: number) => ({ validUntil: now }) },
  { reason: 'wrong_event', rules: (_now: number, eventId: string) => ({ eventId }) },
])(
  'refuses the whole party when the paid guest becomes ineligible after approval ($reason)',
  async ({ reason, rules }) => {
    const f = await partyFixture(true);
    const { paid, approval, guestApproval, reservation } = await f.mixed();
    const other = await f.kit.event({ mode: 'test', templateIds: [paid.templateId] });
    await setRules(f, paid.id, rules(f.ctx.clock.now(), other.id));

    expect((await f.redeem(approval.id)).status).toBe(409);
    expect(await f.totals()).toMatchObject([
      { committed: 0, counted: 0 },
      { committed: 0, counted: 0 },
    ]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 0 });
    expect(
      await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
    ).toEqual({ state: 'held' });
    expect(
      await first(
        f.db,
        'SELECT count(*) n FROM admission_preselections WHERE id IN (?,?) AND consumed_by IS NULL',
        [approval.id, guestApproval.id],
      ),
    ).toEqual({ n: 2 });
    expect(
      await first(f.db, 'SELECT count(*) n FROM scan_presence WHERE scope=?', [
        `event:${f.event.id}`,
      ]),
    ).toEqual({ n: 0 });
    expect(await f.act(paid.id)).toMatchObject({ reason });
  },
);

it('admits all three when revised guest rules still permit entry', async () => {
  const f = await partyFixture(true);
  const { paid, approval } = await f.mixed();
  const now = f.ctx.clock.now();
  await setRules(f, paid.id, { eventId: f.event.id, validFrom: now, validUntil: now + 60_000 });
  const response = await f.redeem(approval.id);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).toMatchObject({ admitted: 3, replay: false });
});
it('keeps a flagged guest out of the party even after ticket holder approval', async () => {
  const f = await partyFixture(true, false, false, 'when_added', true, {
    scan: {
      actions: [{ id: 'check_in', kind: 'check_in', label: 'Admit' }],
      flags: [{ input: 'tier', label: 'Office review', equals: ['blocked'], stop: true }],
    },
    guestInput: { tier: 'blocked' },
  });
  const { paid, approval } = await f.mixed();
  expect((await f.redeem(approval.id)).status).toBe(409);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(await f.act(paid.id)).toMatchObject({ reason: 'check_required' });
});
it.each([false, true])('uses the grant time for the whole party (expires=%s)', async (expires) => {
  const f = await partyFixture(true);
  const { approval, guestApproval, reservation } = await f.mixed();
  const original = f.kit.clock.now();
  const at = expires ? Math.min(approval.expiresAt, guestApproval.expiresAt) : original + 100;
  try {
    const { fired, result } = await beforeBatch(
      f.kit.env,
      RACE_SCAN_CLAIM,
      async () => f.kit.clock.set(at),
      () => f.redeem(approval.id),
    );
    expect(fired).toBe(true);
    if (!expires) {
      expect(result.status).toBe(200);
      expect(
        await first(f.db, 'SELECT entered_at FROM admission_parties WHERE preselection_id=?', [
          approval.id,
        ]),
      ).toEqual({ entered_at: at });
      return;
    }
    expect(result.status).toBe(409);
    expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 0 });
    expect(
      await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
    ).toEqual({ state: 'held' });
  } finally {
    f.kit.clock.set(original);
  }
});

it('rechecks the exact guest policy if it changes between evaluation and commit', async () => {
  const f = await partyFixture(true);
  const { paid, approval, reservation } = await f.mixed();
  const { fired, result } = await beforeBatch(
    f.kit.env,
    RACE_GATE_WRITE,
    () => setRules(f, paid.id, { validUntil: f.ctx.clock.now() }),
    () => f.redeem(approval.id),
  );
  expect(fired).toBe(true);
  expect(result.status).toBe(409);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 0 });
  expect(
    await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
  ).toEqual({ state: 'held' });
});

it('checks both ticket snapshots with a protected sponsor and consumes only the two reservations', async () => {
  const f = await setupReviewedParty('tickets');
  const response = await f.scan({ ...f.body, continuation: f.attempt });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).toMatchObject({ admitted: 3, replay: false });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 0 });
  expect(
    await first(
      f.db,
      "SELECT count(*) n FROM ticket_reservations WHERE state='used' AND scope_id=?",
      [f.event.id],
    ),
  ).toEqual({ n: 2 });
});
