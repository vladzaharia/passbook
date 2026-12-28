import { expect, it } from 'vitest';
import {
  DelegationInvitationSchema,
  DelegationSchema,
} from '../../../shared/contracts/person-delegations.ts';
import { ProfileSharingReviewSchema } from '../../../shared/contracts/profile-sharing-inbox.ts';
import { createApp } from '../../app.ts';
import { first } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { profilePrivacy, updateProfilePrivacy } from '../data-requests/service-profile.ts';
import { beforeBatch } from '../scan/batch-interceptor-test-support.ts';
import { reviewed } from '../scan/profile-checks-fixture.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { delegateRequest, redeemDelegation, revokeDelegation } from './delegation.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { profileSharingInbox, reviewSharingRequest } from './sharing-inbox.ts';

async function prepare(action: 'accept' | 'decline') {
  const f = await fixture(true, true);
  const { ctx, owner, request, pass } = f;
  const actor = await profileOwner(ctx);
  const permit = async (operation: 'preview' | 'accept' | 'decline', ms: number) => {
    const requestGrant = await delegateRequest(ctx, owner.principal, pass.id, {
      action: operation,
      requestId: request.id,
      expectedUserId: owner.owner.id,
      expiresAt: ctx.clock.now() + ms,
    });
    return redeemDelegation(ctx, actor.principal, pass.id, {
      expectedUserId: actor.owner.id,
      invitation: requestGrant.invitation,
    });
  };
  const right = await permit(action, 20000);
  const preview = async () =>
    ProfileSharingReviewSchema.parse(await reviewSharingRequest(ctx, actor.principal, request.id));
  await expect(preview()).rejects.toMatchObject({ status: 404 });
  const reader = await permit('preview', 40000);
  const notice = await preview();
  if (!('delegation' in notice) || !notice.decision)
    throw new Error('Expected one delegated action');
  expect(notice.decision.actions).toEqual([{ operation: action, delegationId: right.id }]);
  expect(notice).not.toHaveProperty('fields');
  expect(notice).not.toHaveProperty('sample');
  expect(await profileSharingInbox(ctx, actor.principal, { limit: 10 })).toEqual({
    items: [],
    nextCursor: null,
  });
  const input = {
    delegationId: right.id,
    expectedRevision: notice.decision.revision,
    operation: action,
    noticeDigest: notice.decision.noticeDigest,
  };
  const key = ctx.ids.id();
  const submit = (op: 'accept' | 'decline' | 'withdraw' = action) =>
    decideProfileRequest(ctx, actor.principal, request.id, { ...input, operation: op }, key);
  return { ...f, actor, preview, submit, right, reader };
}
it.each(['accept', 'decline'] as const)(
  'records an explicit %s without transferring the profile',
  async (action) => {
    const { submit, db, actor, owner, preview, request, ctx, right, pass } = await prepare(action);
    await expect(submit(action === 'accept' ? 'decline' : 'accept')).rejects.toMatchObject({
      status: 404,
    });
    await expect(submit('withdraw')).rejects.toMatchObject({ status: 404 });
    const receipt = await submit();
    expect(receipt.state).toBe(action === 'accept' ? 'approved' : 'declined');
    expect(await submit()).toEqual(receipt);
    expect(await preview()).not.toHaveProperty('decision');
    expect(
      await first(
        db,
        'SELECT actor_user_id,beneficiary_user_id,delegation_id FROM profile_decisions WHERE id=?',
        [receipt.decisionId],
      ),
    ).toEqual({
      actor_user_id: actor.owner.id,
      beneficiary_user_id: owner.owner.id,
      delegation_id: right.id,
    });
    if (action === 'accept') {
      expect(
        await first(db, 'SELECT pass_id FROM profile_view_outbox WHERE id=? AND closed=0', [
          receipt.decisionId,
        ]),
      ).toEqual({ pass_id: pass.id });
      const personal = await profileDecisionNotice(ctx, owner.principal, request.id);
      const withdrawn = await decideProfileRequest(
        ctx,
        owner.principal,
        request.id,
        {
          operation: 'withdraw',
          expectedRevision: personal.revision,
          noticeDigest: personal.noticeDigest,
        },
        ctx.ids.id(),
      );
      expect(withdrawn.state).toBe('withdrawn');
      expect(
        await first(db, 'SELECT closed FROM profile_view_outbox WHERE id=?', [receipt.decisionId]),
      ).toEqual({ closed: 1 });
    }
  },
);
it('expires the decision while the preview stays valid', async () => {
  const { kit, submit, preview } = await prepare('accept');
  kit.clock.advance(20000);
  await expect(submit()).rejects.toMatchObject({ status: 404 });
  expect(await preview()).not.toHaveProperty('decision');
});
it.each(['reader', 'right'] as const)(
  'requires current %s authority inside the write transaction',
  async (kind) => {
    const f = await prepare('accept');
    const { ctx, owner, submit, pass, request } = f;
    const grant = f[kind];
    const result = await beforeBatch(
      ctx.env,
      'profile_grant_fields',
      () =>
        revokeDelegation(ctx, owner.principal, pass.id, grant.id, {
          expectedUserId: owner.owner.id,
          revision: grant.revision,
        }),
      () => submit().catch((error: unknown) => error),
    );
    expect(result.fired).toBe(true);
    expect([403, 404, 409]).toContain((result.result as { status?: number }).status);
    expect(
      await first(ctx.env.DB, 'SELECT id FROM profile_decisions WHERE request_id=?', [request.id]),
    ).toBeNull();
  },
);
it('continues the beneficiary’s actual visit once after an explicitly delegated approval', async () => {
  const f = await prepare('accept');
  const active = await reviewed({
    ...f,
    decide: async (operation) => {
      expect(operation).toBe('accept');
      await f.submit();
    },
  });
  expect((await active.outcome()).status).toBe(200);
  const result = await active.act();
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ kind: 'ok' });
  expect(await (await active.act()).json()).toMatchObject({ kind: 'ok', replay: true });
});

it.each(['expiry', 'revocation'] as const)(
  'stops disclosure and admission after delegated approval on %s',
  async (reason) => {
    const f = await prepare('accept');
    const active = await reviewed({
      ...f,
      decide: async () => {
        await f.submit();
      },
    });
    expect((await active.outcome()).status).toBe(200);
    if (reason === 'expiry') f.kit.clock.advance(20_000);
    else
      await revokeDelegation(f.ctx, f.owner.principal, f.pass.id, f.right.id, {
        expectedUserId: f.owner.owner.id,
        revision: f.right.revision,
      });
    expect((await active.act()).ok).toBe(false);
    expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
    const head = await first<{ closed: number; expires_at: number }>(
      f.db,
      'SELECT closed,expires_at FROM profile_view_outbox WHERE pass_id=?',
      [f.pass.id],
    );
    expect(head?.expires_at).toBe(f.right.expiresAt);
    if (reason === 'revocation') expect(head?.closed).toBe(1);
  },
);

it('expires a staff view at the decision right deadline even if the policy lasts longer', async () => {
  const f = await prepare('accept');
  const active = await reviewed({
    ...f,
    decide: async () => {
      await f.submit();
      f.kit.clock.advance(19_000);
    },
  });
  expect(
    await first(f.db, 'SELECT expires_at FROM profile_viewer_receipts WHERE pass_id=?', [
      f.pass.id,
    ]),
  ).toEqual({ expires_at: f.right.expiresAt });
  f.kit.clock.advance(1000);
  const view = await f.kit.post(f.scanner.headers, `/profile-checks/${active.attemptId}/view`, {
    operation: 'refresh',
    receiptId: active.receiptId,
  });
  expect(await view.json()).toMatchObject({ step: 'desk' });
  expect((await active.outcome()).status).toBe(409);
});

it('shows current invitation state only to the beneficiary and never returns a stored code', async () => {
  const f = await prepare('accept');
  const invite = await delegateRequest(f.ctx, f.owner.principal, f.pass.id, {
    action: 'decline',
    requestId: f.request.id,
    expectedUserId: f.owner.owner.id,
    expiresAt: f.ctx.clock.now() + 30_000,
  });
  const summary = async () =>
    ProfileSharingReviewSchema.parse(
      await reviewSharingRequest(f.ctx, f.owner.principal, f.request.id),
    );
  const before = await summary();
  expect(before).toMatchObject({
    delegations: expect.arrayContaining([
      {
        id: invite.id,
        action: 'decline',
        accepted: false,
        requestId: f.request.id,
        expiresAt: invite.expiresAt,
        revision: 1,
      },
      { ...f.right, accepted: true },
    ]),
  });
  expect(JSON.stringify(before)).not.toContain(invite.invitation);
  expect(await f.preview()).not.toHaveProperty('delegations');
  const grant = await redeemDelegation(f.ctx, f.actor.principal, f.pass.id, {
    expectedUserId: f.actor.owner.id,
    invitation: invite.invitation,
  });
  await expect(
    revokeDelegation(f.ctx, f.owner.principal, f.pass.id, invite.id, {
      expectedUserId: f.owner.owner.id,
      revision: 1,
    }),
  ).rejects.toMatchObject({ status: 409 });
  await revokeDelegation(f.ctx, f.owner.principal, f.pass.id, grant.id, {
    expectedUserId: f.owner.owner.id,
    revision: grant.revision,
  });
  expect(JSON.stringify(await summary())).not.toContain(grant.id);
});

it('refuses a view if the delegation ends during its grant', async () => {
  const f = await prepare('accept');
  const step = (await (await f.preflight()).json()) as { request: { attemptId: string } };
  await f.submit();
  const result = await beforeBatch(
    f.ctx.env,
    'profile_viewer_receipts',
    () =>
      revokeDelegation(f.ctx, f.owner.principal, f.pass.id, f.right.id, {
        expectedUserId: f.owner.owner.id,
        revision: f.right.revision,
      }),
    () =>
      f.kit.post(f.scanner.headers, `/profile-checks/${step.request.attemptId}/view`, {
        operation: 'open',
      }),
  );
  expect(result.fired).toBe(true);
  expect(await result.result.json()).not.toMatchObject({ step: 'display' });
  expect(
    await first(f.db, 'SELECT id FROM profile_viewer_receipts WHERE pass_id=?', [f.pass.id]),
  ).toBeNull();
});

it.each(['suspended', 'erased'] as const)(
  'denies invitation redemption after account %s',
  async (status) => {
    const f = await prepare('accept');
    const actor = await profileOwner(f.ctx);
    const { etag } = await profilePrivacy(f.ctx, actor.principal);
    await updateProfilePrivacy(
      f.ctx,
      actor.principal,
      { expectedUserId: actor.owner.id, status },
      etag,
    );
    const invitation = await delegateRequest(f.ctx, f.owner.principal, f.pass.id, {
      action: 'preview',
      requestId: f.request.id,
      expectedUserId: f.owner.owner.id,
      expiresAt: f.ctx.clock.now() + 15000,
    });
    await expect(
      redeemDelegation(f.ctx, actor.principal, f.pass.id, {
        expectedUserId: actor.owner.id,
        invitation: invitation.invitation,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await first(f.db, 'SELECT delegate_user_id FROM person_delegations WHERE id=?', [
        invitation.id,
      ]),
    ).toEqual({ delegate_user_id: null });
  },
);

it('issues, redeems and revokes through separate personal browser sessions', async () => {
  const { owner, ctx, pass, request } = await fixture(true, true);
  const delegate = await profileOwner(ctx);
  const app = createApp({ clock: ctx.clock, stores: createAuthStores(ctx.env, ctx.clock) });
  const base = 'https://wallet.test/api/v1/me/profile';
  const path = `${base}/passes/${pass.id}/delegations`;
  const post = (url: string, account: typeof owner, body: object) =>
    app.request(
      url,
      {
        method: 'POST',
        headers: {
          ...account.headers,
          'content-type': 'application/json',
          'x-passbook-account': account.owner.id,
        },
        body: JSON.stringify({ expectedUserId: account.owner.id, ...body }),
      },
      ctx.env,
    );
  const issued = await post(path, owner, {
    action: 'preview',
    requestId: request.id,
    expiresAt: ctx.clock.now() + 60_000,
  });
  expect(issued.headers.get('cache-control')).toContain('no-store');
  const { invitation } = DelegationInvitationSchema.parse(await issued.json());
  const accepted = await post(`${path}/accept`, delegate, { invitation });
  const grant = DelegationSchema.parse(await accepted.json());
  expect(grant.revision).toBe(2);
  expect((await post(`${path}/accept`, delegate, { invitation })).status).toBe(404);
  const review = (account: typeof owner) =>
    app.request(`${base}/sharing/${request.id}`, { headers: account.headers }, ctx.env);
  expect(await (await review(delegate)).json()).toMatchObject({ delegation: 'preview' });
  expect(await (await review(owner)).json()).toMatchObject({
    delegations: [{ ...grant, accepted: true }],
  });
  const revoke = (account: typeof owner) =>
    post(`${path}/${grant.id}/revoke`, account, { revision: grant.revision });
  expect((await revoke(delegate)).status).toBe(404);
  expect((await revoke(owner)).status).toBe(200);
  expect((await review(delegate)).status).toBe(404);
});
