import { expect, it } from 'vitest';
import { ProfileSharingReviewSchema } from '../../../shared/contracts/profile-sharing-inbox.ts';
import { first } from '../../platform/db.ts';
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
