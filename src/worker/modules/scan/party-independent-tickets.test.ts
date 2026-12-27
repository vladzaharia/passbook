import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { confirmAdmission, previewAdmission } from './party-preselection.ts';
import { partyOptions } from './repo-party-options.ts';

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
