import { expect, it } from 'vitest';
import type { IncludedGuest } from '../../../shared/contracts/scan-guest-visit.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { occurrence } from './admission-units-test-fixture.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { key, ORIGIN } from './test-kit.ts';

it('keeps the event schedule and admission limits fixed across edits', async () => {
  const { kit, event } = await occurrence(2, 3, false, false);
  const app = createApp({ stores: kit.fake.stores, clock: kit.clock });
  const edit = (patch: Record<string, unknown>) =>
    app.request(
      `${ORIGIN}/api/v1/scan-events/${event.id}`,
      {
        method: 'PATCH',
        headers: { ...kit.fake.admin({ mode: 'test' }), 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      },
      kit.env,
    );
  for (const patch of [
    { reentry: true },
    { capacity: 4 },
    { hardLimit: false },
    { timeZone: 'America/Los_Angeles' },
    { closesAt: kit.clock.now() + 120000 },
  ]) {
    const response = await edit(patch);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'EVENT_ADMISSION_FIXED' });
  }
  const result = await edit({ name: 'Evening' });
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    name: 'Evening',
    reentry: false,
    capacity: 2,
    hardLimit: true,
    unitAdmission: { arrivals: 3 },
  });
});

it('frees a place after final exit while retaining the first arrival', async () => {
  const { act, pass, totals, db, event } = await occurrence(1, 2, false, false);
  const ticket = await pass();
  const next = await pass();
  const operation = key();
  expect(await act(ticket.id, false, operation)).toMatchObject({ kind: 'ok', replay: false });
  expect(await act(ticket.id, false, operation)).toMatchObject({ kind: 'ok', replay: true });
  expect(await act(next.id)).toMatchObject({ reason: 'capacity_full' });
  expect(await act(ticket.id, true)).toMatchObject({ kind: 'ok' });
  expect(await act(ticket.id)).toMatchObject({ reason: 'already_done' });
  await expect(
    run(
      db,
      `INSERT INTO admission_visits(id,org_id,mode,scope_id,unit_id,visit_no,entry_id,counted_from)
      SELECT ?,org_id,mode,scope_id,unit_id,2,?,counted_from+1 FROM admission_visits WHERE scope_id=?`,
      [key(), key(), event.id],
    ),
  ).rejects.toThrow(/event does not permit re-entry/);
  expect(await totals()).toEqual([
    { dimension: 'arrivals', maximum: 2, committed: 1, counted: 1 },
    { dimension: 'places', maximum: 1, committed: 0, counted: 0 },
  ]);
  expect(await act(next.id)).toMatchObject({ kind: 'ok' });
  expect(await totals()).toMatchObject([
    { committed: 2, counted: 2 },
    { committed: 1, counted: 1 },
  ]);
});

it('records independent final exits for a member, an included guest and a paid ticket', async () => {
  const f = await partyFixture(true, false, false, 'when_added', false);
  const { approval, paid, reservation } = await f.mixed();
  const sponsor = f.selection.passId;
  const path = '/parties/included';
  const guests = async () => {
    const response = await f.kit.get(f.entry.headers, `${path}?passId=${sponsor}`);
    expect(response.status).toBe(200);
    return response.json<IncludedGuest[]>();
  };
  const counts = async (inside: number) => {
    expect(await f.totals()).toMatchObject([
      { dimension: 'arrivals', committed: 3, counted: 3 },
      { dimension: 'places', committed: inside, counted: inside },
    ]);
  };
  const response = await f.redeem(approval.id);
  expect(response.status).toBe(200);
  const receipt = await response.json<{ receiptId: string }>();
  expect(receipt).toMatchObject({ admitted: 3, replay: false });
  expect(await (await f.redeem(approval.id)).json()).toMatchObject({
    receiptId: receipt.receiptId,
    replay: true,
  });
  await counts(3);

  const [guest] = await guests();
  if (!guest) throw new Error('Missing included guest');
  expect(guest).toMatchObject({ inside: true, canReturn: false });
  const departure = {
    unitId: guest.unitId,
    visitId: guest.visitId,
    direction: 'out',
    confirmed: true,
    idempotencyKey: key(),
  };
  const move = () => f.kit.post(f.entry.headers, `${path}/visit`, departure);
  expect((await move()).status).toBe(200);
  expect(await (await move()).json()).toMatchObject({ replay: true });
  expect(await guests()).toEqual([{ ...guest, inside: false, canReturn: false }]);
  const returning = await f.kit.post(f.entry.headers, `${path}/visit`, {
    ...departure,
    direction: 'in',
    idempotencyKey: key(),
  });
  expect(returning.status).toBe(409);
  await counts(2);

  expect(await f.act(sponsor, true)).toMatchObject({ kind: 'ok' });
  expect(await f.act(sponsor)).toMatchObject({ reason: 'already_done' });
  await counts(1);
  expect(await f.act(paid.id, true)).toMatchObject({
    kind: 'ok',
    counts: { event: { arrived: 3, inside: 0 } },
  });
  expect(await f.act(paid.id)).toMatchObject({ reason: 'already_done' });
  expect(await (await f.redeem(approval.id)).json()).toMatchObject({
    receiptId: receipt.receiptId,
    replay: true,
  });
  await counts(0);
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 1 });
  expect(
    await first(f.db, 'SELECT state,revision FROM ticket_reservations WHERE id=?', [reservation]),
  ).toEqual({ state: 'used', revision: 2 });
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM admission_unit_debits WHERE allowance_id=?', [
      f.allowance,
    ]),
  ).toEqual({ n: 1 });
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM admission_visits WHERE scope_id=?', [f.event.id]),
  ).toEqual({ n: 3 });
});
