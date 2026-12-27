import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { occurrence } from './admission-units-test-fixture.ts';
import { cancelAdmission, confirmAdmission, previewAdmission } from './party-preselection.ts';
import { partyOptions } from './repo-party-options.ts';
import { key } from './test-kit.ts';

async function setup() {
  const { kit, db, event, entry, templateId, totals, pass, act } = await occurrence(3, 3, true);
  const { ctx } = kit;
  const sessionId = ctx.ids.id();
  await run(
    db,
    `INSERT INTO scanning_sessions(id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
    SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ eventId: event.id }), entry.id],
  );
  await run(
    db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [sessionId, entry.id],
  );
  const staff = await kit.staff('manager');
  expect(
    (await kit.post(entry.headers, '/staff', { staffId: staff.id, pin: staff.pin })).status,
  ).toBe(200);
  const member = await profileOwner(ctx);
  const user = member.owner;
  await run(
    db,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [user.primary_email, user.id, ctx.clock.now()],
  );
  const ticket = await kit.scanPass(
    templateId,
    {},
    { mode: 'test', holderEmail: user.primary_email },
  );
  await enrollTestProfile(ctx, member.principal, ticket.id, {
    expectedUserId: user.id,
    optIn: true,
  });
  await linkBeneficiary(
    ctx,
    member.principal,
    ticket.id,
    {
      mode: 'test',
      ownerGeneration: ticket.ownerGeneration,
      expectedUserId: user.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const rule = ctx.ids.id();
  const allowance = ctx.ids.id();
  await run(
    db,
    `INSERT INTO membership_admission_rules(id,org_id,mode,scope_id,sponsor_pass_id,visit_guest_max,period_guest_max)
    VALUES (?,?,'test',?,?,2,3)`,
    [rule, kit.org.id, event.id, ticket.id],
  );
  await run(
    db,
    `INSERT INTO membership_allowances(id,org_id,mode,scope_id,rule_id,period_ref,from_ms,until_ms,issued)
    VALUES (?,?,'test',?,?,'cycle',?,?,3)`,
    [allowance, kit.org.id, event.id, rule, ctx.clock.now() - 1000, ctx.clock.now() + 3600000],
  );
  const selection = {
    scopeId: event.id,
    scannerId: entry.id,
    sessionId,
    passId: ticket.id,
    operationKey: key(),
    expectedUserId: user.id,
    role: 'member' as const,
    included: 2,
    guestApprovals: [],
  };
  const options = await partyOptions(ctx, member.principal);
  expect(options).toMatchObject([
    { scopeId: event.id, sessionId, scannerId: entry.id, passId: ticket.id, maxGuests: 2 },
  ]);
  const preview = await previewAdmission(ctx, member.principal, selection);
  const confirm = () =>
    confirmAdmission(ctx, member.principal, { selection, digest: preview.digest });
  const redeem = (approvalId: string) =>
    kit.post(entry.headers, '/parties', {
      approvalId,
      idempotencyKey: selection.operationKey,
      input: { code: ticket.scanCode, method: 'camera' },
      actionId: 'check_in',
    });
  return {
    kit,
    db,
    event,
    entry,
    ctx,
    member,
    selection,
    allowance,
    preview,
    confirm,
    redeem,
    totals,
    pass,
    act,
  };
}

describe('explicit party approval', () => {
  it('admits three units and debits two included uses only once', async () => {
    const f = await setup();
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
    const f = await setup();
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
    const f = await setup();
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
