import { expect, it } from 'vitest';
import { ScanOutcomeSchema } from '../../../shared/contracts/scan.ts';
import { first, run } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { confirmAdmission, previewAdmission } from './party-preselection.ts';
import { partyOptions } from './repo-party-options.ts';
import { key } from './test-kit.ts';

it.each([0, 1, 2])(
  'admits two independent tickets with %i included uses left',
  async (remaining) => {
    const f = await partyFixture();
    await run(f.db, 'UPDATE membership_allowances SET issued=? WHERE id=?', [
      remaining,
      f.allowance,
    ]);
    expect(await partyOptions(f.ctx, f.member.principal)).toMatchObject([
      { passId: f.selection.passId, maxGuests: 2, maxIncluded: remaining },
    ]);
    const a = await f.invite();
    const b = await f.invite(2);
    const selection = {
      ...f.selection,
      included: 0,
      guestApprovals: [a.guestApproval.id, b.guestApproval.id],
    };
    const preview = await previewAdmission(f.ctx, f.member.principal, selection);
    const approval = await confirmAdmission(f.ctx, f.member.principal, {
      selection,
      digest: preview.digest,
    });
    const response = await f.redeem(approval.id);
    expect(response.status, await response.clone().text()).toBe(200);
    const receipt = await response.json<{ receiptId: string }>();
    expect(receipt).toMatchObject({ admitted: 3, replay: false });
    expect(await (await f.redeem(approval.id)).json()).toMatchObject({
      receiptId: receipt.receiptId,
      replay: true,
    });
    expect(await f.act(a.paid.id, true)).toMatchObject({ kind: 'ok' });
    expect(await f.act(a.paid.id, true)).toMatchObject({ reason: 'not_inside' });
    expect(await f.act(b.paid.id)).toMatchObject({ reason: 'still_inside' });
    expect(await f.totals()).toMatchObject([
      { committed: 3, counted: 3 },
      { committed: 2, counted: 2 },
    ]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 0 });
    expect(
      await first(
        f.db,
        "SELECT count(*) n FROM ticket_reservations WHERE id IN (?,?) AND state='used'",
        [a.reservation, b.reservation],
      ),
    ).toEqual({ n: 2 });
  },
);

it('admits one ticket and one included guest when one included use remains', async () => {
  const f = await partyFixture();
  await run(f.db, 'UPDATE membership_allowances SET issued=1 WHERE id=?', [f.allowance]);
  const { approval, reservation } = await f.mixed();
  const result = await f.redeem(approval.id);
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ admitted: 3, replay: false });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 1 });
  expect(
    await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
  ).toEqual({ state: 'used' });
});

it('moves a paid ticket independently of the sponsor and the included guest', async () => {
  const f = await partyFixture();
  const { approval, paid, reservation } = await f.mixed();
  const response = await f.redeem(approval.id);
  expect(response.status).toBe(200);
  const { receiptId } = await response.json<{ receiptId: string }>();
  const place = `event:${f.event.id}`;
  const revision = () => first(f.db, 'SELECT rev FROM scan_place_revs WHERE place=?', [place]);
  const presence = (id: string) =>
    first(
      f.db,
      'SELECT state,last_scan_id,prev_scan_id FROM scan_presence WHERE scope=? AND pass_id=?',
      [place, id],
    );
  const unit = await first<{ id: string }>(
    f.db,
    'SELECT id FROM admission_units WHERE scope_id=? AND pass_id=?',
    [f.event.id, paid.id],
  );
  if (!unit) throw new Error('Missing paid unit');
  expect(await revision()).toEqual({ rev: 1 });
  expect(await presence(paid.id)).toEqual({
    state: 'in',
    last_scan_id: unit.id,
    prev_scan_id: null,
  });
  const undo = await f.kit.post(f.entry.headers, `/scans/${receiptId}/undo`, {
    idempotencyKey: key(),
  });
  expect(undo.ok).toBe(false);
  const operation = key();
  const left = ScanOutcomeSchema.parse(await f.act(paid.id, true, operation));
  expect(left).toMatchObject({ kind: 'ok', replay: false });
  expect(await f.act(paid.id, true, operation)).toMatchObject({
    scanId: left.scanId,
    replay: true,
  });
  expect(await (await f.redeem(approval.id)).json()).toMatchObject({ receiptId, replay: true });
  expect(await revision()).toEqual({ rev: 2 });
  expect(await presence(paid.id)).toEqual({
    state: 'out',
    last_scan_id: left.scanId,
    prev_scan_id: unit.id,
  });
  expect(await presence(f.selection.passId)).toMatchObject({
    state: 'in',
    last_scan_id: receiptId,
  });
  expect(await f.totals()).toMatchObject([
    { committed: 3, counted: 3 },
    { committed: 2, counted: 2 },
  ]);
  const returned = ScanOutcomeSchema.parse(await f.act(paid.id));
  expect(returned).toMatchObject({ kind: 'ok' });
  expect(await revision()).toEqual({ rev: 3 });
  expect(await presence(paid.id)).toEqual({
    state: 'in',
    last_scan_id: returned.scanId,
    prev_scan_id: left.scanId,
  });
  expect(
    await first(
      f.db,
      'SELECT visit_no,entry_id FROM admission_visits WHERE unit_id=? AND exit_id IS NULL',
      [unit.id],
    ),
  ).toEqual({ visit_no: 2, entry_id: returned.scanId });
  expect(await f.totals()).toMatchObject([
    { committed: 3, counted: 3 },
    { committed: 3, counted: 3 },
  ]);
  expect(
    await first(f.db, 'SELECT state,revision FROM ticket_reservations WHERE id=?', [reservation]),
  ).toEqual({ state: 'used', revision: 2 });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 1 });
});

it('does not overwrite existing ticket presence or commit only part of a party', async () => {
  const f = await partyFixture();
  const { approval, paid, reservation } = await f.mixed();
  const now = f.ctx.clock.now();
  const previous = f.ctx.ids.id();
  await run(
    f.db,
    `INSERT INTO scan_presence (pass_id,org_id,scope,state,tracking,entered_at,first_at,last_entry_at,last_scan_id)
     VALUES (?,?,?,'in',1,?,?,?,?)`,
    [paid.id, f.kit.org.id, `event:${f.event.id}`, now, now, now, previous],
  );
  expect((await f.redeem(approval.id)).ok).toBe(false);
  expect(
    await first(f.db, 'SELECT last_scan_id FROM scan_presence WHERE pass_id=?', [paid.id]),
  ).toEqual({
    last_scan_id: previous,
  });
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(
    await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
  ).toEqual({
    state: 'held',
  });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({
    used: 0,
  });
});
