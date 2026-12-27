import { describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { invitationStatus, inviteGuest } from './party-invites.ts';
import { cancelAdmission, confirmAdmission, previewAdmission } from './party-preselection.ts';
import { key, startScanCredentialTransfer } from './test-kit.ts';

describe('explicit party approval', () => {
  it('admits three units and debits two included uses only once', async () => {
    const f = await partyFixture();
    expect(f.preview).toMatchObject({ entrants: 3, included: 2, remaining: 1 });
    const approval = await f.confirm();
    expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
    const code = await f.kit.codeOf(f.selection.passId);
    const review = await f.kit.post(f.entry.headers, '/parties/review', { code, method: 'camera' });
    expect(review.status).toBe(200);
    expect(await review.json()).toMatchObject({
      approvalId: approval.id,
      admitted: 3,
      included: 2,
    });
    const res = await f.redeem(approval.id);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    const receipt = await res.json<{ receiptId: string }>();
    expect(receipt).toMatchObject({ admitted: 3, replay: false });
    expect(await (await f.redeem(approval.id)).json()).toMatchObject({
      receiptId: receipt.receiptId,
      admitted: 3,
      replay: true,
    });
    expect(await f.totals()).toMatchObject([
      { committed: 3, counted: 3 },
      { committed: 3, counted: 3 },
    ]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 2 });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM admission_party_lines WHERE party_id=?', [
        receipt.receiptId,
      ]),
    ).toEqual({ n: 3 });
  });
  it('leaves the whole party out if another gate takes a place after confirmation', async () => {
    const f = await partyFixture();
    const approval = await f.confirm();
    expect(await f.act((await f.pass()).id)).toMatchObject({ kind: 'ok' });
    expect((await f.redeem(approval.id)).status).toBe(409);
    expect(await f.totals()).toMatchObject([
      { committed: 1, counted: 1 },
      { committed: 1, counted: 1 },
    ]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 0 });
    expect(
      await first(f.db, 'SELECT consumed_by FROM admission_preselections WHERE id=?', [
        approval.id,
      ]),
    ).toEqual({ consumed_by: null });
  });
  it('rejects a changed plan or a revoked approval', async () => {
    const f = await partyFixture();
    await expect(
      confirmAdmission(f.ctx, f.member.principal, {
        selection: { ...f.selection, included: 1 },
        digest: f.preview.digest,
      }),
    ).rejects.toMatchObject({ code: 'ADMISSION_CHANGED' });
    const approval = await f.confirm();
    await cancelAdmission(f.ctx, f.member.principal, approval.id);
    expect((await f.redeem(approval.id)).status).toBe(409);
    expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  });
});

describe('a member, one included guest and a separate ticket', () => {
  it('spends only the three approved units and replays the entire result once', async () => {
    const f = await partyFixture();
    const {
      approval,
      guestApproval,
      paid,
      reservation,
      result,
      invitation,
      guest,
      guestSelection,
    } = await f.mixed();
    await expect(invitationStatus(f.ctx, guest.principal, invitation.id)).rejects.toMatchObject({
      code: 'ADMISSION_CHANGED',
    });
    await expect(previewAdmission(f.ctx, guest.principal, guestSelection)).rejects.toMatchObject({
      code: 'ADMISSION_CHANGED',
    });
    expect(
      await first(f.db, 'SELECT token_hash<>? AS hashed FROM admission_guest_invites WHERE id=?', [
        invitation.code,
        invitation.id,
      ]),
    ).toEqual({ hashed: 1 });
    expect(result).toMatchObject({ entrants: 3, included: 1, remaining: 2 });
    const review = await f.kit.post(f.entry.headers, '/parties/review', {
      method: 'camera',
      code: await f.kit.codeOf(f.selection.passId),
    });
    expect(await review.json()).toMatchObject({
      approvalId: approval.id,
      admitted: 3,
      included: 1,
    });
    const response = await f.redeem(approval.id);
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const receipt = await response.json<{ receiptId: string }>();
    expect(receipt).toMatchObject({ admitted: 3, replay: false });
    expect(await (await f.redeem(approval.id)).json()).toMatchObject({
      receiptId: receipt.receiptId,
      replay: true,
    });
    expect(await f.totals()).toMatchObject([
      { committed: 3, counted: 3 },
      { committed: 3, counted: 3 },
    ]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 1 });
    expect(
      await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
    ).toEqual({ state: 'used' });
    expect(
      await first(f.db, 'SELECT consumed_by FROM admission_preselections WHERE id=?', [
        guestApproval.id,
      ]),
    ).toEqual({ consumed_by: receipt.receiptId });
    expect(
      await first(
        f.db,
        `SELECT count(*) AS n FROM admission_party_lines line JOIN admission_units u ON u.id=line.unit_id
      WHERE line.party_id=? AND ((line.role='member' AND u.pass_id=?) OR (line.role='guest' AND u.pass_id=?)
      OR (line.role='included' AND u.pass_id IS NULL AND u.sponsor_unit_id=?))`,
        [receipt.receiptId, f.selection.passId, paid.id, receipt.receiptId],
      ),
    ).toEqual({ n: 3 });
  });
  it('rolls back the member and included guest when the paid guest revokes approval', async () => {
    const f = await partyFixture();
    const { approval, guest, guestApproval, reservation } = await f.mixed();
    await cancelAdmission(f.ctx, guest.principal, guestApproval.id);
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
      await first(f.db, 'SELECT consumed_by FROM admission_preselections WHERE id=?', [
        approval.id,
      ]),
    ).toEqual({ consumed_by: null });
    expect(
      await first(f.db, 'SELECT COUNT(*) AS n FROM admission_units WHERE scope_id=?', [f.event.id]),
    ).toEqual({ n: 0 });
  });

  it('leaves the reserved ticket and included allowance untouched if another entrant takes capacity', async () => {
    const f = await partyFixture();
    const { approval, guestApproval, reservation } = await f.mixed();
    expect(await f.act((await f.pass()).id)).toMatchObject({ kind: 'ok' });
    expect((await f.redeem(approval.id)).status).toBe(409);
    expect(await f.totals()).toMatchObject([
      { committed: 1, counted: 1 },
      { committed: 1, counted: 1 },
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
        'SELECT count(*) AS n FROM admission_preselections WHERE id IN (?,?) AND consumed_by IS NULL',
        [approval.id, guestApproval.id],
      ),
    ).toEqual({ n: 2 });
  });
  it('refuses the entire mixed admission after the paid guest transfers the ticket', async () => {
    const f = await partyFixture();
    const { approval, paid, reservation } = await f.mixed();
    await startScanCredentialTransfer(f.kit, paid.id);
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
  });
  it('does not debit the member when a separate gate has already admitted the guest', async () => {
    const f = await partyFixture();
    const { approval, paid } = await f.mixed();
    const gate = await f.kit.scanner({
      mode: 'test',
      eventId: f.event.id,
      settings: { direction: 'in', staffSignIn: true },
    });
    const staff = await makeScanStaff(f.kit.fx, {
      orgId: f.kit.org.id,
      role: 'manager',
      pin: '467258',
    });
    expect(
      (await f.kit.post(gate.headers, '/staff', { staffId: staff.id, pin: staff.pin })).status,
    ).toBe(200);
    const other = await f.kit.post(gate.headers, '/actions', {
      input: { method: 'camera', code: paid.scanCode },
      actionId: 'check_in',
      idempotencyKey: key(),
      clientTs: f.kit.clock.now(),
    });
    expect(await other.json()).toMatchObject({ kind: 'ok' });
    expect((await f.redeem(approval.id)).status).toBe(409);
    expect(await f.totals()).toMatchObject([
      { committed: 1, counted: 1 },
      { committed: 1, counted: 1 },
    ]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: 0 });
    expect(
      await first(f.db, 'SELECT consumed_by FROM admission_preselections WHERE id=?', [
        approval.id,
      ]),
    ).toEqual({ consumed_by: null });
  });
});

it('admits two separately approved guest tickets and spends no included allowance', async () => {
  const f = await partyFixture();
  const { scopeId, scannerId, sessionId, passId, expectedUserId, operationKey } = f.selection;
  const invitation = { scopeId, scannerId, sessionId, passId, expectedUserId, operationKey };
  await expect(
    inviteGuest(f.ctx, f.member.principal, { ...invitation, slot: 2 }),
  ).rejects.toMatchObject({ status: 409 });
  const a = await f.invite();
  await expect(inviteGuest(f.ctx, f.member.principal, invitation)).rejects.toMatchObject({
    status: 409,
  });
  const b = await f.invite(2);
  expect(a.invitation.code).not.toBe(b.invitation.code);
  expect(a.guestApproval.id).not.toBe(b.guestApproval.id);
  await expect(
    inviteGuest(f.ctx, f.member.principal, { ...invitation, slot: 2 }),
  ).rejects.toMatchObject({ status: 409 });
  const selection = {
    ...f.selection,
    included: 0,
    guestApprovals: [a.guestApproval.id, b.guestApproval.id],
  };
  const preview = await previewAdmission(f.ctx, f.member.principal, selection);
  expect(preview).toMatchObject({ entrants: 3, included: 0 });
  const approval = await confirmAdmission(f.ctx, f.member.principal, {
    selection,
    digest: preview.digest,
  });
  const res = await f.redeem(approval.id);
  expect(res.status, await res.clone().text()).toBe(200);
  const receipt = await res.json<{ receiptId: string }>();
  expect(receipt).toMatchObject({ admitted: 3, replay: false });
  expect(await (await f.redeem(approval.id)).json()).toMatchObject({
    admitted: 3,
    replay: true,
    receiptId: receipt.receiptId,
  });
  expect(
    await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
  ).toEqual({ used: 0 });
  expect(
    await first(
      f.db,
      "SELECT COUNT(*) n FROM ticket_reservations WHERE id IN (?,?) AND state='used'",
      [a.reservation, b.reservation],
    ),
  ).toEqual({ n: 2 });
  expect(
    await first(
      f.db,
      "SELECT COUNT(*) n FROM admission_party_lines WHERE party_id=? AND role='guest'",
      [receipt.receiptId],
    ),
  ).toEqual({ n: 2 });
});
it('rolls back the complete party when the second ticket holder revokes', async () => {
  const f = await partyFixture();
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
  await cancelAdmission(f.ctx, b.guest.principal, b.guestApproval.id);
  expect((await f.redeem(approval.id)).status).toBe(409);
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
  expect(
    await first(
      f.db,
      "SELECT COUNT(*) n FROM ticket_reservations WHERE id IN (?,?) AND state='held'",
      [a.reservation, b.reservation],
    ),
  ).toEqual({ n: 2 });
});
