import { expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { seedRequiredPolicies, verifyRequiredPolicies } from './decision-required-test-fixtures.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from './service-relationships.ts';
import { profileSharingInbox } from './sharing-inbox.ts';

it('makes one private decision, replays only the same request, and withdraws without releasing fields', async () => {
  const kit = await setupKit();
  const { ctx } = kit;
  const owner = await profileOwner(ctx);
  const other = await profileOwner(ctx);
  await run(
    ctx.env.DB,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [owner.owner.primary_email, owner.owner.id, ctx.clock.now()],
  );
  const pass = await kit.pass({ mode: 'test', holderEmail: owner.owner.primary_email });
  const request = {
    mode: 'test' as const,
    ownerGeneration: pass.ownerGeneration,
    expectedUserId: owner.owner.id,
  };
  await enrollTestProfile(ctx, owner.principal, pass.id, {
    expectedUserId: owner.owner.id,
    optIn: true,
  });
  const policy = {
    ...sharingPolicyFixture,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
  };
  const terms = JSON.stringify(policy);
  await run(
    ctx.env.DB,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at) VALUES (?,'test',?,1,?,?,?)`,
    [pass.orgId, policy.policyId, terms, owner.owner.id, ctx.clock.now()],
  );
  await run(
    ctx.env.DB,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',0,'when_added',?,?)`,
    [
      ctx.ids.id(),
      pass.orgId,
      pass.id,
      pass.releaseId,
      policy.policyId,
      policy.familyId,
      terms,
      ctx.clock.now(),
    ],
  );
  const separate = {
    ...policy,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
  };
  const separateTerms = JSON.stringify(separate);
  await run(
    ctx.env.DB,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at) VALUES (?,'test',?,1,?,?,?)`,
    [pass.orgId, separate.policyId, separateTerms, owner.owner.id, ctx.clock.now()],
  );
  await run(
    ctx.env.DB,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',0,'when_added',?,?)`,
    [
      ctx.ids.id(),
      pass.orgId,
      pass.id,
      pass.releaseId,
      separate.policyId,
      separate.familyId,
      separateTerms,
      ctx.clock.now(),
    ],
  );
  const requiredPolicies = await seedRequiredPolicies(kit, owner, pass, policy);
  await linkBeneficiary(
    ctx,
    owner.principal,
    pass.id,
    { ...request, beneficiarySlot: 'self' },
    prepareRelationshipRequests,
  );
  const page = await profileSharingInbox(ctx, owner.principal, { limit: 1, passId: pass.id });
  expect(page.items).toHaveLength(1);
  expect(page.nextCursor).not.toBeNull();
  const next = await profileSharingInbox(ctx, owner.principal, {
    limit: 1,
    passId: pass.id,
    cursor: page.nextCursor ?? undefined,
  });
  expect(next.items).toHaveLength(1);
  expect(next.items[0]?.requestId).not.toBe(page.items[0]?.requestId);
  expect(await profileSharingInbox(ctx, other.principal, { limit: 10 })).toEqual({
    items: [],
    nextCursor: null,
  });
  expect(await profileSharingInbox(ctx, owner.principal, { limit: 10, passId: 'other' })).toEqual({
    items: [],
    nextCursor: null,
  });
  const row = await first<{ id: string }>(
    ctx.env.DB,
    'SELECT q.id FROM profile_requests q JOIN pass_profile_policies p ON p.id=q.pass_policy_id WHERE q.pass_id=? AND p.policy_id=?',
    [pass.id, policy.policyId],
  );
  if (!row) throw new Error('Missing request');
  await expect(profileDecisionNotice(ctx, other.principal, row.id)).rejects.toMatchObject({
    status: 404,
  });
  const app = createApp({
    clock: ctx.clock,
    stores: { ...denyAllStores, sessions: createSessionStore(ctx.env, ctx.clock) },
  });
  const listing = await app.request(
    `https://wallet.test/api/v1/me/profile/sharing?passId=${pass.id}`,
    { headers: owner.headers },
    ctx.env,
  );
  expect(listing.status).toBe(200);
  expect(((await listing.json()) as { items: unknown[] }).items).toHaveLength(4);
  const response = await app.request(
    `https://wallet.test/api/v1/me/profile/sharing/${row.id}`,
    { headers: owner.headers },
    ctx.env,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const body = (await response.json()) as Record<string, unknown>;
  expect(JSON.stringify(body)).not.toContain('field_version');
  const notice = await profileDecisionNotice(ctx, owner.principal, row.id);
  expect(notice.fields).toEqual([{ output: 'full_name', available: true, assurance: 'self' }]);
  const input = {
    operation: 'accept' as const,
    expectedRevision: notice.revision,
    noticeDigest: notice.noticeDigest,
  };
  await expect(
    decideProfileRequest(
      ctx,
      owner.principal,
      row.id,
      { ...input, noticeDigest: 'changed' },
      'other',
    ),
  ).rejects.toMatchObject({ status: 409 });
  const accepted = await decideProfileRequest(ctx, owner.principal, row.id, input, 'key');
  expect(accepted).toMatchObject({ state: 'approved', revision: 2 });
  expect(await decideProfileRequest(ctx, owner.principal, row.id, input, 'key')).toEqual(accepted);
  await expect(
    decideProfileRequest(ctx, owner.principal, row.id, { ...input, operation: 'decline' }, 'key'),
  ).rejects.toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
  expect(await first(ctx.env.DB, 'SELECT COUNT(*) AS n FROM profile_access_events')).toEqual({
    n: 0,
  });
  expect(
    await first(ctx.env.DB, 'SELECT COUNT(*) AS n FROM profile_grant_fields WHERE decision_id=?', [
      accepted.decisionId,
    ]),
  ).toEqual({ n: 1 });
  const second = await first<{ id: string }>(
    ctx.env.DB,
    'SELECT q.id FROM profile_requests q JOIN pass_profile_policies p ON p.id=q.pass_policy_id WHERE q.pass_id=? AND p.policy_id=?',
    [pass.id, separate.policyId],
  );
  if (!second) throw new Error('Missing second request');
  const otherNotice = await profileDecisionNotice(ctx, owner.principal, second.id);
  await decideProfileRequest(
    ctx,
    owner.principal,
    second.id,
    {
      operation: 'decline',
      expectedRevision: otherNotice.revision,
      noticeDigest: otherNotice.noticeDigest,
    },
    'decline-other',
  );
  expect(
    await first(ctx.env.DB, 'SELECT state FROM profile_requests WHERE id=?', [row.id]),
  ).toEqual({ state: 'approved' });
  expect(
    await first(ctx.env.DB, 'SELECT suppressed FROM profile_checks WHERE family_id=?', [
      policy.familyId,
    ]),
  ).toEqual({ suppressed: 0 });
  expect(
    await first(ctx.env.DB, 'SELECT suppressed FROM profile_checks WHERE family_id=?', [
      separate.familyId,
    ]),
  ).toEqual({ suppressed: 1 });
  await verifyRequiredPolicies(kit, owner, pass, requiredPolicies);
  const updated = await profileDecisionNotice(ctx, owner.principal, row.id);
  const withdrawn = await decideProfileRequest(
    ctx,
    owner.principal,
    row.id,
    {
      operation: 'withdraw',
      expectedRevision: updated.revision,
      noticeDigest: updated.noticeDigest,
    },
    'withdraw',
  );
  expect(withdrawn).toMatchObject({ state: 'withdrawn', revision: 3 });
  expect(
    await first(ctx.env.DB, 'SELECT state FROM profile_requests WHERE id=?', [row.id]),
  ).toEqual({ state: 'withdrawn' });
  const reauthorize = await profileDecisionNotice(ctx, owner.principal, row.id);
  const again = {
    operation: 'accept' as const,
    expectedRevision: reauthorize.revision,
    noticeDigest: reauthorize.noticeDigest,
  };
  const attempts = await Promise.all([
    decideProfileRequest(ctx, owner.principal, row.id, again, 'concurrent'),
    decideProfileRequest(ctx, owner.principal, row.id, again, 'concurrent'),
  ]);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(
    await first(ctx.env.DB, 'SELECT check_revision FROM profile_decisions WHERE id=?', [
      attempts[0]?.decisionId,
    ]),
  ).toEqual({ check_revision: 3 });
  await run(ctx.env.DB, "UPDATE users SET status='disabled' WHERE id=?", [owner.owner.id]);
  await expect(profileDecisionNotice(ctx, owner.principal, row.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    decideProfileRequest(ctx, owner.principal, row.id, again, 'concurrent'),
  ).rejects.toMatchObject({ status: 404 });
});
