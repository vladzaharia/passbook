import { expect } from 'vitest';
import { first, run } from '../../platform/db.ts';
import type { setupKit } from '../passes/pass-test-fixtures.ts';
import type { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import type { profileOwner } from './profile-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { linkBeneficiary } from './service-relationships.ts';

type Kit = Awaited<ReturnType<typeof setupKit>>;
type Owner = Awaited<ReturnType<typeof profileOwner>>;
type Pass = Awaited<ReturnType<Kit['pass']>>;
type Policy = typeof sharingPolicyFixture;

export async function seedRequiredPolicies(kit: Kit, owner: Owner, pass: Pass, policy: Policy) {
  const { ctx } = kit;
  const requiredPolicies = [0, 1].map(() => ({
    ...policy,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
  }));
  for (const p of requiredPolicies) {
    const json = JSON.stringify(p);
    await run(
      ctx.env.DB,
      `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at) VALUES (?,'test',?,1,?,?,?)`,
      [pass.orgId, p.policyId, json, owner.owner.id, ctx.clock.now()],
    );
    await run(
      ctx.env.DB,
      `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',1,'first_scan',?,?)`,
      [
        ctx.ids.id(),
        pass.orgId,
        pass.id,
        pass.releaseId,
        p.policyId,
        p.familyId,
        json,
        ctx.clock.now(),
      ],
    );
  }
  return requiredPolicies;
}

export async function verifyRequiredPolicies(
  kit: Kit,
  owner: Owner,
  pass: Pass,
  requiredPolicies: Policy[],
) {
  const { ctx } = kit;
  const request = {
    mode: 'test' as const,
    ownerGeneration: pass.ownerGeneration,
    expectedUserId: owner.owner.id,
  };
  const requestFor = async (policyId: string, passId: string) => {
    const found = await first<{ id: string }>(
      ctx.env.DB,
      'SELECT q.id FROM profile_requests q JOIN pass_profile_policies p ON p.id=q.pass_policy_id WHERE q.pass_id=? AND p.policy_id=?',
      [passId, policyId],
    );
    if (!found) throw new Error('Missing required request');
    return found.id;
  };
  const earlyPolicy = requiredPolicies[0];
  const refusedPolicy = requiredPolicies[1];
  if (!earlyPolicy || !refusedPolicy) throw new Error('Missing policies');
  const earlyId = await requestFor(earlyPolicy.policyId, pass.id);
  const early = await profileDecisionNotice(ctx, owner.principal, earlyId);
  expect(early.state).toBe('upcoming');
  expect(
    (
      await decideProfileRequest(
        ctx,
        owner.principal,
        earlyId,
        { operation: 'accept', expectedRevision: early.revision, noticeDigest: early.noticeDigest },
        'early',
      )
    ).state,
  ).toBe('approved');
  const refusedId = await requestFor(refusedPolicy.policyId, pass.id);
  const before = await profileDecisionNotice(ctx, owner.principal, refusedId);
  await decideProfileRequest(
    ctx,
    owner.principal,
    refusedId,
    { operation: 'decline', expectedRevision: before.revision, noticeDigest: before.noticeDigest },
    'required-decline',
  );
  const after = await profileDecisionNotice(ctx, owner.principal, refusedId);
  expect(after.deskRequired).toBe(true);
  await expect(
    decideProfileRequest(
      ctx,
      owner.principal,
      refusedId,
      { operation: 'accept', expectedRevision: after.revision, noticeDigest: after.noticeDigest },
      'required-retry',
    ),
  ).rejects.toMatchObject({ code: 'PROFILE_DESK_REQUIRED' });
  const renewed = await kit.pass({ mode: 'test', holderEmail: owner.owner.primary_email });
  await run(
    ctx.env.DB,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',0,'when_added',?,?)`,
    [
      ctx.ids.id(),
      renewed.orgId,
      renewed.id,
      renewed.releaseId,
      refusedPolicy.policyId,
      refusedPolicy.familyId,
      JSON.stringify(refusedPolicy),
      ctx.clock.now(),
    ],
  );
  await linkBeneficiary(
    ctx,
    owner.principal,
    renewed.id,
    { ...request, ownerGeneration: renewed.ownerGeneration, beneficiarySlot: 'self' },
    prepareRelationshipRequests,
  );
  const renewedId = await requestFor(refusedPolicy.policyId, renewed.id);
  const renewedNotice = await profileDecisionNotice(ctx, owner.principal, renewedId);
  expect(renewedNotice.deskRequired).toBe(true);
  await expect(
    decideProfileRequest(
      ctx,
      owner.principal,
      renewedId,
      {
        operation: 'accept',
        expectedRevision: renewedNotice.revision,
        noticeDigest: renewedNotice.noticeDigest,
      },
      'renewed',
    ),
  ).rejects.toMatchObject({ code: 'PROFILE_DESK_REQUIRED' });
}
