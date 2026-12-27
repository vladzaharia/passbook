import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { profileDecisionNotice } from './decision.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { enrollTestProfile, inviteBeneficiary, linkBeneficiary } from './service-relationships.ts';
import { profileSharingInbox } from './sharing-inbox.ts';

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
  await run(
    ctx.env.DB,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [purchaser.owner.primary_email, purchaser.owner.id, ctx.clock.now()],
  );
  const firstPass = await issue(a, purchaser, purchaser, 'Arc');
  const secondPass = await issue(a, purchaser, beneficiary, 'Arc');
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
  for (const kit of [a, b]) {
    const pass = await kit.pass({ mode: 'live', holderEmail: purchaser.owner.primary_email });
    await linkBeneficiary(
      ctx,
      purchaser.principal,
      pass.id,
      {
        mode: 'live',
        ownerGeneration: pass.ownerGeneration,
        expectedUserId: purchaser.owner.id,
        beneficiarySlot: 'self',
      },
      prepareRelationshipRequests,
    );
    for (const subject of [purchaser, beneficiary, guest])
      expect((await list(subject, pass.id)).items).toEqual([]);
    expect(
      await first(ctx.env.DB, 'SELECT 1 FROM profile_requests WHERE pass_id=?', [pass.id]),
    ).toBeNull();
  }
});
