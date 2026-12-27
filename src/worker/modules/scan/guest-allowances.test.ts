import { expect, it } from 'vitest';
import type {
  GuestAllowancePage,
  GuestAllowanceRequest,
} from '../../../shared/contracts/scan-guest-allowances.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { occurrence } from './admission-units-test-fixture.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { invitationStatus } from './party-invites.ts';
import { confirmAdmission, previewAdmission } from './party-preselection.ts';
import { partyOptions } from './repo-party-options.ts';
import { ORIGIN, startScanCredentialTransfer } from './test-kit.ts';

it('sets one membership allowance in Test, binds the event and refuses a second grant', async () => {
  const { kit, event, pass, db } = await occurrence(8, 12, true);
  const ticket = await pass();
  const app = createApp({ stores: kit.fake.stores, clock: kit.clock });
  const request = (body?: GuestAllowanceRequest, mode: 'live' | 'test' = 'test') =>
    app.request(
      `${ORIGIN}/api/v1/scan-events/${event.id}/guest-allowances`,
      {
        method: body ? 'POST' : 'GET',
        headers: { ...kit.fake.admin({ mode }), 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      kit.env,
    );
  const read = await request();
  expect(read.status, await read.clone().text()).toBe(200);
  const page = await read.json<GuestAllowancePage>();
  expect(page).toMatchObject({
    arrivals: 12,
    nextCursor: null,
    items: [{ passId: ticket.id, allowance: null }],
  });
  expect(JSON.stringify(page)).not.toContain(ticket.scanCode);
  const choice = {
    passId: ticket.id,
    ownerGeneration: ticket.ownerGeneration,
    eventRevision: page.eventRevision,
    included: 2,
  };
  expect((await request(choice, 'live')).status).toBe(403);
  for (const bad of [
    { eventRevision: choice.eventRevision + 1 },
    { ownerGeneration: choice.ownerGeneration + 1 },
    { passId: kit.ctx.ids.id() },
  ])
    expect((await request({ ...choice, ...bad })).status).toBe(409);
  const issued = await request(choice);
  expect(issued.status, await issued.clone().text()).toBe(200);
  const grant = await issued.json<{ id: string }>();
  expect(grant).toMatchObject({ passId: ticket.id, included: 2, remaining: 2 });
  expect(await (await request(choice)).json()).toEqual(grant);
  expect((await request({ ...choice, included: 1 })).status).toBe(409);
  expect((await request({ ...choice, included: 3 })).status).toBe(422);
  expect(await (await request()).json()).toMatchObject({ items: [{ allowance: grant }] });
  expect(
    await first(db, 'SELECT count(*) AS n FROM membership_allowances WHERE scope_id=?', [event.id]),
  ).toEqual({ n: 1 });
});

it('makes the included guests available for a single approved three-person admission', async () => {
  const f = await partyFixture(true);
  expect(f.preview).toMatchObject({ entrants: 3, included: 2, remaining: 0 });
  const confirmation = await f.confirm();
  const checkIn = await f.redeem(confirmation.id);
  expect(checkIn.status, await checkIn.clone().text()).toBe(200);
  expect(await checkIn.json()).toMatchObject({ admitted: 3, replay: false });
  expect(await (await f.redeem(confirmation.id)).json()).toMatchObject({
    admitted: 3,
    replay: true,
  });
  expect(
    await first(f.db, 'SELECT used,issued FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 2, issued: 2 });
});

it('uses a single-event list session from console setup for independent tickets', async () => {
  const f = await partyFixture(true, true);
  const first = await f.invite();
  const second = await f.invite(2);
  const selection = {
    ...f.selection,
    included: 0,
    guestApprovals: [first.guestApproval.id, second.guestApproval.id],
  };
  const preview = await previewAdmission(f.ctx, f.member.principal, selection);
  const approval = await confirmAdmission(f.ctx, f.member.principal, {
    selection,
    digest: preview.digest,
  });
  const session = await f.kit.get(f.entry.headers, '/session');
  expect(await session.json()).toMatchObject({
    event: { id: f.event.id, unitAdmission: true },
    staff: { role: 'manager' },
  });
  const code = await f.kit.codeOf(f.selection.passId);
  const review = await f.kit.post(f.entry.headers, '/parties/review', { code, method: 'wedge' });
  expect(review.status, await review.clone().text()).toBe(200);
  expect(await review.json()).toMatchObject({ admitted: 3, included: 0, approvalId: approval.id });
  const result = await f.redeem(approval.id);
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ admitted: 3, replay: false });
});

it('drops the sponsor and its invite during transfer, before staff can admit the party', async () => {
  const f = await partyFixture(true);
  const { approval, invitation } = await f.mixed();
  await startScanCredentialTransfer(f.kit, f.selection.passId);
  expect(await partyOptions(f.ctx, f.member.principal)).toEqual([]);
  await expect(invitationStatus(f.ctx, f.member.principal, invitation.id)).rejects.toMatchObject({
    status: 409,
  });
  expect((await f.redeem(approval.id)).status).toBe(409);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
});

it('refuses a transferred second ticket, even with a valid first approval', async () => {
  const f = await partyFixture(true);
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
  await startScanCredentialTransfer(f.kit, b.paid.id);
  await expect(invitationStatus(f.ctx, f.member.principal, b.invitation.id)).rejects.toMatchObject({
    status: 409,
  });
  await expect(previewAdmission(f.ctx, f.member.principal, selection)).rejects.toMatchObject({
    status: 409,
  });
  expect((await f.redeem(approval.id)).status).toBe(409);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(
    await first(
      f.db,
      "SELECT count(*) n FROM ticket_reservations WHERE id IN (?,?) AND state='held'",
      [a.reservation, b.reservation],
    ),
  ).toEqual({ n: 2 });
});

it('keeps a mixed event and template session out of the private selector', async () => {
  const f = await partyFixture(true);
  await run(f.db, 'UPDATE scanning_sessions SET accepts=? WHERE id=?', [
    JSON.stringify({ eventIds: [f.event.id], templateIds: [f.ctx.ids.id()] }),
    f.selection.sessionId,
  ]);
  expect(await partyOptions(f.ctx, f.member.principal)).toEqual([]);
  await expect(f.confirm()).rejects.toMatchObject({ status: 409 });
});
