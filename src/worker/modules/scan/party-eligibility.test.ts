import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { guestTicketOptions, invitationStatus } from './party-invites.ts';
import { previewAdmission } from './party-preselection.ts';

type Fixture = Awaited<ReturnType<typeof partyFixture>>;

async function change(f: Fixture, passId: string, reason: 'expired' | 'voided' | 'event') {
  if (reason === 'event') {
    // The event has a current filter for the sponsor, but the paid pass no longer matches.
    await run(
      f.db,
      "UPDATE scan_events SET match_input='tier',match_values=?,config_epoch=config_epoch+1 WHERE id=?",
      [JSON.stringify(['member']), f.event.id],
    );
    await run(
      f.db,
      "UPDATE passes SET personalization=json_set(personalization,'$.tier','member') WHERE id=?",
      [f.selection.passId],
    );
    return;
  }
  await run(
    f.db,
    `UPDATE pass_versions SET pass_json=json_set(pass_json,?,json(?))
     WHERE pass_id=? AND version=(SELECT version FROM passes WHERE id=?)`,
    [
      reason === 'expired' ? '$.expirationDate' : '$.voided',
      reason === 'expired' ? JSON.stringify(new Date(f.ctx.clock.now() - 1).toISOString()) : 'true',
      passId,
      passId,
    ],
  );
}

it.each(['expired', 'voided', 'event'] as const)(
  'excludes an ineligible paid ticket at selection (%s)',
  async (reason) => {
    const f = await partyFixture(true);
    const { guest, guestSelection } = await f.prepareGuest(1, (passId) =>
      change(f, passId, reason),
    );
    expect(await guestTicketOptions(f.ctx, guest.principal, guestSelection.code)).toEqual([]);
    await expect(previewAdmission(f.ctx, guest.principal, guestSelection)).rejects.toMatchObject({
      code: 'ADMISSION_CHANGED',
    });
  },
);

it.each(['expired', 'voided'] as const)(
  'keeps all counts and benefits unchanged when the paid ticket is %s before entry',
  async (reason) => {
    const f = await partyFixture(true);
    const { paid, approval, invitation, reservation } = await f.mixed();
    await change(f, paid.id, reason);
    await expect(invitationStatus(f.ctx, f.member.principal, invitation.id)).rejects.toMatchObject({
      code: 'ADMISSION_CHANGED',
    });
    expect((await f.redeem(approval.id)).status).toBe(409);
    expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 0 });
    expect(
      await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
    ).toEqual({ state: 'held' });
  },
);
