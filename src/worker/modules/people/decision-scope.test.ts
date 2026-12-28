import { expect, it } from 'vitest';
import { ProfileSharingReviewSchema } from '../../../shared/contracts/profile-sharing-inbox.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { beforeStatement } from '../scan/batch-interceptor-test-support.ts';
import { profileAccess } from './access.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { delegateRequest, redeemDelegation, revokeDelegation } from './delegation.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { beneficiaryTarget, commitRelationship } from './repo-relationships.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { enrollTestProfile, inviteBeneficiary, linkBeneficiary } from './service-relationships.ts';
import { profileSharingInbox, reviewSharingRequest } from './sharing-inbox.ts';

type Account = Awaited<ReturnType<typeof profileOwner>>;
async function issue(kit: Kit, purchaser: Account, beneficiary: Account, recipient: string) {
  const { ctx } = kit;
  const pass = await kit.pass({ mode: 'test', holderEmail: purchaser.owner.primary_email });
  const terms = JSON.stringify({ ...sharingPolicyFixture, recipient });
  await run(
    ctx.env.DB,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
     VALUES (?,'test','p',1,?,?,?) ON CONFLICT DO NOTHING`,
    [pass.orgId, terms, purchaser.owner.id, ctx.clock.now()],
  );
  await run(
    ctx.env.DB,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at)
     VALUES (?,?,'test',?,?,'p',1,'f','check_in',0,'when_added',?,?)`,
    [ctx.ids.id(), pass.orgId, pass.id, pass.releaseId, terms, ctx.clock.now()],
  );
  const selection = {
    mode: 'test' as const,
    ownerGeneration: pass.ownerGeneration,
    expectedUserId: purchaser.owner.id,
  };
  await enrollTestProfile(ctx, purchaser.principal, pass.id, {
    expectedUserId: purchaser.owner.id,
    optIn: true,
  });
  if (beneficiary.owner.id === purchaser.owner.id) {
    await linkBeneficiary(
      ctx,
      purchaser.principal,
      pass.id,
      { ...selection, beneficiarySlot: 'self' },
      prepareRelationshipRequests,
    );
  } else {
    const seat = { ...selection, beneficiarySlot: 'seat-2' };
    const { invitation } = await inviteBeneficiary(ctx, purchaser.principal, pass.id, seat);
    const claim = { expectedUserId: beneficiary.owner.id, invitation };
    await enrollTestProfile(ctx, beneficiary.principal, pass.id, { ...claim, optIn: true });
    await linkBeneficiary(
      ctx,
      beneficiary.principal,
      pass.id,
      { ...seat, ...claim },
      prepareRelationshipRequests,
    );
  }
  const request = await first<{ id: string }>(
    ctx.env.DB,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [pass.id],
  );
  if (!request) throw new Error('No beneficiary request');
  return { pass, requestId: request.id };
}

it('limits the selected second pass to its named beneficiary, even across issuers and modes', async () => {
  const a = await setupKit();
  const b = await setupKit({ db: a.env.DB });
  const { ctx } = a;
  const purchaser = await profileOwner(ctx);
  const beneficiary = await profileOwner(ctx);
  const guest = await profileOwner(ctx);
  const reviewer = await profileOwner(ctx);
  await run(
    ctx.env.DB,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [purchaser.owner.primary_email, purchaser.owner.id, ctx.clock.now()],
  );
  const firstPass = await issue(a, purchaser, purchaser, 'Arc');
  const secondPass = await issue(a, purchaser, beneficiary, 'Arc');
  const separateGuest = await issue(a, purchaser, guest, 'Arc');
  const other = await issue(b, purchaser, beneficiary, 'Other issuer');
  expect(other.pass.orgId).not.toBe(secondPass.pass.orgId);
  const list = (subject: Account, passId: string) =>
    profileSharingInbox(ctx, subject.principal, { limit: 10, passId });
  const select = await list(beneficiary, secondPass.pass.id);
  expect(select.items).toHaveLength(1);
  expect(select.items[0]).toMatchObject({
    passId: secondPass.pass.id,
    requestId: secondPass.requestId,
    policy: { recipient: 'Arc' },
  });
  expect(JSON.stringify(select)).not.toContain(other.pass.id);
  expect(JSON.stringify(select)).not.toContain(firstPass.pass.id);
  expect(
    await profileDecisionNotice(ctx, beneficiary.principal, secondPass.requestId),
  ).toMatchObject({ requestId: secondPass.requestId, policy: { recipient: 'Arc' } });
  for (const denied of [purchaser, guest]) {
    expect(await list(denied, secondPass.pass.id)).toEqual({ items: [], nextCursor: null });
    await expect(
      profileDecisionNotice(ctx, denied.principal, secondPass.requestId),
    ).rejects.toMatchObject({ status: 404 });
  }
  expect((await list(beneficiary, firstPass.pass.id)).items).toEqual([]);
  await expect(
    profileDecisionNotice(ctx, beneficiary.principal, firstPass.requestId),
  ).rejects.toMatchObject({ status: 404 });
  expect((await list(beneficiary, other.pass.id)).items).toHaveLength(1);
  const delegate = async (action: 'list' | 'preview', actor = purchaser) => {
    const invite = await delegateRequest(ctx, beneficiary.principal, secondPass.pass.id, {
      expectedUserId: beneficiary.owner.id,
      requestId: secondPass.requestId,
      action,
      expiresAt: ctx.clock.now() + 60_000,
    });
    return redeemDelegation(ctx, actor.principal, secondPass.pass.id, {
      expectedUserId: actor.owner.id,
      invitation: invite.invitation,
    });
  };
  const listed = await delegate('list');
  expect((await list(purchaser, secondPass.pass.id)).items[0]?.delegation).toBe('list');
  await expect(
    reviewSharingRequest(ctx, purchaser.principal, secondPass.requestId),
  ).rejects.toMatchObject({ status: 404 });
  const reader = await delegate('preview');
  const app = createApp({ clock: ctx.clock, stores: createAuthStores(ctx.env, ctx.clock) });
  const reviewUrl = `https://wallet.test/api/v1/me/profile/sharing/${secondPass.requestId}`;
  await delegate('preview', reviewer);
  expect((await list(reviewer, secondPass.pass.id)).items).toEqual([]);
  const reply = await app.request(reviewUrl, { headers: reviewer.headers }, ctx.env);
  expect(reply.headers.get('cache-control')).toContain('no-store');
  expect(ProfileSharingReviewSchema.parse(await reply.json())).toMatchObject({
    requestId: secondPass.requestId,
    delegation: 'preview',
  });
  expect((await app.request(reviewUrl, { headers: guest.headers }, ctx.env)).status).toBe(404);
  expect(
    (
      await app.request(
        reviewUrl.replace(secondPass.requestId, separateGuest.requestId),
        { headers: reviewer.headers },
        ctx.env,
      )
    ).status,
  ).toBe(404);
  expect((await list(purchaser, separateGuest.pass.id)).items).toEqual([]);
  expect((await list(guest, separateGuest.pass.id)).items[0]?.requestId).toBe(
    separateGuest.requestId,
  );
  await expect(
    reviewSharingRequest(ctx, purchaser.principal, separateGuest.requestId),
  ).rejects.toMatchObject({ status: 404 });
  const inbox = await profileSharingInbox(ctx, purchaser.principal, { limit: 10 });
  expect(inbox.items.map((item) => item.passId).sort()).toEqual(
    [firstPass.pass.id, secondPass.pass.id].sort(),
  );
  const review = await reviewSharingRequest(ctx, purchaser.principal, secondPass.requestId);
  expect(review).toMatchObject({
    requestId: secondPass.requestId,
    passId: secondPass.pass.id,
    delegation: 'preview',
  });
  for (const key of ['fields', 'sample', 'noticeDigest', 'revision', 'deskRequired'])
    expect(review).not.toHaveProperty(key);
  expect(JSON.stringify(review)).not.toContain(beneficiary.owner.id);
  expect((await list(purchaser, other.pass.id)).items).toEqual([]);
  await expect(
    reviewSharingRequest(ctx, purchaser.principal, other.requestId),
  ).rejects.toMatchObject({ status: 404 });
  const notice = await profileDecisionNotice(ctx, beneficiary.principal, secondPass.requestId);
  for (const operation of ['accept', 'decline', 'withdraw'] as const)
    await expect(
      decideProfileRequest(
        ctx,
        purchaser.principal,
        secondPass.requestId,
        {
          expectedRevision: notice.revision,
          noticeDigest: notice.noticeDigest,
          operation,
        },
        ctx.ids.id(),
      ),
    ).rejects.toMatchObject({ status: 404 });
  const denied = await beforeStatement(
    ctx.env,
    'WITH rights AS',
    () =>
      revokeDelegation(ctx, beneficiary.principal, secondPass.pass.id, reader.id, {
        revision: reader.revision,
        expectedUserId: beneficiary.owner.id,
      }),
    () =>
      reviewSharingRequest(ctx, purchaser.principal, secondPass.requestId).catch(
        (error: unknown) => error,
      ),
  );
  expect(denied.fired).toBe(true);
  expect(denied.result).toMatchObject({ status: 404 });
  expect((await list(purchaser, secondPass.pass.id)).items[0]?.delegation).toBe('list');
  await revokeDelegation(ctx, beneficiary.principal, secondPass.pass.id, listed.id, {
    revision: listed.revision,
    expectedUserId: beneficiary.owner.id,
  });
  expect((await list(purchaser, secondPass.pass.id)).items).toEqual([]);
  for (const kit of [a, b]) {
    const pass = await kit.pass({ mode: 'live', holderEmail: purchaser.owner.primary_email });
    // Seed an existing Live relationship to verify inbox isolation after rollout closes creation.
    const target = await beneficiaryTarget(ctx, purchaser.principal, pass.id);
    if (!target) throw new Error('Missing Live pass');
    const profile = await profileAccess(ctx, purchaser.principal, true);
    const row = {
      orgId: pass.orgId,
      mode: 'live' as const,
      passId: pass.id,
      relationshipId: ctx.ids.id(),
      relationshipGeneration: 1,
      ownerGeneration: pass.ownerGeneration,
      subjectId: ctx.ids.id(),
      subjectLinkId: ctx.ids.id(),
      beneficiarySlot: 'self',
      now: ctx.clock.now(),
    };
    await commitRelationship(
      ctx,
      purchaser.principal,
      target,
      profile,
      row,
      true,
      await prepareRelationshipRequests(ctx, row),
    );
    for (const subject of [purchaser, beneficiary, guest])
      expect((await list(subject, pass.id)).items).toEqual([]);
    expect(
      await first(ctx.env.DB, 'SELECT 1 FROM profile_requests WHERE pass_id=?', [pass.id]),
    ).toBeNull();
  }
});
