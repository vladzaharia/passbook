import { expect, it, vi } from 'vitest';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { handleProfileFirstUse, recoverProfileFirstUse } from '../people/jobs.ts';
import { reviewSharingRequest } from '../people/sharing-inbox.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { confirmAdmission, previewAdmission } from './party-preselection.ts';
import { key, ORIGIN } from './test-kit.ts';

async function setup(askAt: 'first_scan' | 'when_added') {
  const f = await partyFixture();
  const { kit, ctx, db, member } = f;
  const { guest, paid, guestSelection } = await f.prepareGuest();
  const policy = {
    ...sharingPolicyFixture,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
    purpose: 'visit_receipt',
    channel: 'email_delivery',
    outputs: ['email'],
    assurance: 'endpoint',
    allowedRequired: [false],
    allowedAskAt: [askAt],
  };
  await run(
    db,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
     VALUES (?,'test',?,1,?,?,?)`,
    [paid.orgId, policy.policyId, JSON.stringify(policy), member.owner.id, ctx.clock.now()],
  );
  const app = createApp({ stores: kit.fake.stores, clock: kit.clock });
  const headers = { ...kit.fake.admin({ mode: 'test' }), 'content-type': 'application/json' };
  const url = `${ORIGIN}/api/v1/passes/${paid.id}/profile-policies`;
  const before = await app.request(url, { headers }, kit.env);
  expect(before.status).toBe(200);
  const { expectedPolicyEpoch, expectedOwnerGeneration } = await before.json<{
    expectedPolicyEpoch: number;
    expectedOwnerGeneration: number;
  }>();
  const attached = await app.request(
    url,
    {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': key() },
      body: JSON.stringify({
        check: { policyId: policy.policyId, policyVersion: 1, required: false, askAt },
        expectedPolicyEpoch,
        expectedOwnerGeneration,
      }),
    },
    kit.env,
  );
  expect(attached.status, await attached.clone().text()).toBe(201);
  const request = await first<{ id: string }>(
    db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [paid.id],
  );
  if (!request) throw new Error('Missing guest request');
  const decide = async (operation: 'accept' | 'withdraw') => {
    const notice = await profileDecisionNotice(ctx, guest.principal, request.id);
    await decideProfileRequest(
      ctx,
      guest.principal,
      request.id,
      { operation, expectedRevision: notice.revision, noticeDigest: notice.noticeDigest },
      key(),
    );
  };
  const guestPreview = await previewAdmission(ctx, guest.principal, guestSelection);
  const guestApproval = await confirmAdmission(ctx, guest.principal, {
    selection: guestSelection,
    digest: guestPreview.digest,
  });
  const selection = {
    ...f.selection,
    included: 1,
    guestApprovals: [guestApproval.id],
  };
  const preview = await previewAdmission(ctx, member.principal, selection);
  const approval = await confirmAdmission(ctx, member.principal, {
    selection,
    digest: preview.digest,
  });
  const job = createJobContext(kit.env, 'profile.first_use', { clock: kit.clock });
  const deliver = () =>
    handleProfileFirstUse({ kind: 'profile.first_use', orgId: paid.orgId, passId: paid.id }, job);
  const mark = () =>
    first(
      db,
      'SELECT scan_id,guest_unit_id,decision_id,cancelled_at FROM profile_first_uses WHERE request_id=?',
      [request.id],
    );
  const delivery = () =>
    first(db, 'SELECT scan_id,pass_id,status FROM profile_deliveries WHERE request_id=?', [
      request.id,
    ]);
  const send = vi.spyOn(kit.env.JOBS, 'send');
  const admit = () => f.redeem(approval.id);
  return { ...f, guest, paid, request, decide, job, deliver, mark, delivery, send, admit };
}

it.each(['first_scan', 'when_added'] as const)(
  'captures a private receipt for the independent guest exactly once (%s)',
  async (askAt) => {
    const f = await setup(askAt);
    if (askAt === 'when_added') await f.decide('accept');
    expect(await f.mark()).toBeNull();
    const response = await f.admit();
    expect(response.status, await response.clone().text()).toBe(200);
    const receipt = await response.json<{ receiptId: string }>();
    expect(receipt).toEqual({
      receiptId: expect.any(String),
      admitted: 3,
      replay: false,
      counts: expect.objectContaining({
        event: expect.objectContaining({ arrived: 3, inside: 3 }),
      }),
    });
    expect(await (await f.admit()).json()).toEqual({ ...receipt, replay: true, counts: null });
    const unit = await first<{ id: string }>(
      f.db,
      'SELECT id FROM admission_units WHERE pass_id=?',
      [f.paid.id],
    );
    expect(await f.mark()).toEqual({
      scan_id: receipt.receiptId,
      guest_unit_id: unit?.id,
      decision_id: askAt === 'when_added' ? expect.any(String) : null,
      cancelled_at: null,
    });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM scans WHERE pass_id=?', [f.paid.id]),
    ).toEqual({ n: 0 });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM profile_first_uses WHERE scan_id=?', [
        receipt.receiptId,
      ]),
    ).toEqual({ n: 1 });
    expect(f.send.mock.calls.filter(([item]) => item.kind === 'profile.first_use')).toEqual([
      [{ kind: 'profile.first_use', orgId: f.paid.orgId, passId: f.paid.id }],
    ]);
    await expect(reviewSharingRequest(f.ctx, f.member.principal, f.request.id)).rejects.toThrow();
    if (askAt === 'first_scan') {
      expect(
        await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
      ).toEqual({ state: 'pending' });
      await f.deliver();
      expect(await f.delivery()).toBeNull();
      await f.decide('accept');
    }
    await Promise.all([f.deliver(), f.deliver()]);
    await recoverProfileFirstUse(f.job);
    expect(await f.delivery()).toEqual({
      scan_id: receipt.receiptId,
      pass_id: f.paid.id,
      status: 'captured',
    });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM profile_deliveries WHERE request_id=?', [
        f.request.id,
      ]),
    ).toEqual({ n: 1 });
    f.send.mockRestore();
  },
);

it('never releases the guest receipt after a withdrawal', async () => {
  const f = await setup('when_added');
  await f.decide('accept');
  expect((await f.admit()).status).toBe(200);
  await f.decide('withdraw');
  await f.deliver();
  expect(await f.mark()).toMatchObject({ cancelled_at: expect.any(Number) });
  expect(await f.delivery()).toBeNull();
  f.send.mockRestore();
});

it('keeps the guest request upcoming after a failed admission', async () => {
  const failed = await setup('first_scan');
  expect(await failed.act((await failed.pass()).id)).toMatchObject({ kind: 'ok' });
  expect((await failed.admit()).status).not.toBe(200);
  expect(await failed.mark()).toBeNull();
  expect(await failed.delivery()).toBeNull();
  expect(
    await first(failed.db, 'SELECT state FROM profile_requests WHERE id=?', [failed.request.id]),
  ).toEqual({ state: 'upcoming' });
  failed.send.mockRestore();
});
