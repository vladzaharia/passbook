import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { profilePrivacy, updateProfilePrivacy } from '../data-requests/service-profile.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { key, setupScanKit } from '../scan/test-kit.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from './desk-proof.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { approveReset, previewReset } from './reset-approval.ts';
import { enrollTestProfile, linkBeneficiary } from './service-relationships.ts';

it('records a fresh customer reset approval without clearing the family refusal', async () => {
  const kit = await setupScanKit();
  const { ctx } = kit;
  const db = ctx.env.DB;
  const tpl = await kit.scanTemplate('Test day pass', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const owner = await profileOwner(ctx);
  const other = await profileOwner(ctx);
  await run(
    db,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [owner.owner.primary_email, owner.owner.id, ctx.clock.now()],
  );
  const pass = await kit.scanPass(
    tpl,
    {},
    { mode: 'test', holderEmail: owner.owner.primary_email },
  );
  const policy = {
    ...sharingPolicyFixture,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
    deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: ctx.clock.now() + 600_000 },
  };
  const terms = JSON.stringify(policy);
  await run(
    db,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at) VALUES (?,'test',?,1,?,?,?)`,
    [pass.orgId, policy.policyId, terms, owner.owner.id, ctx.clock.now()],
  );
  await run(
    db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',1,'when_added',?,?)`,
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
  await run(db, 'UPDATE passes SET profile_required=1 WHERE id=?', [pass.id]);
  await enrollTestProfile(ctx, owner.principal, pass.id, {
    expectedUserId: owner.owner.id,
    optIn: true,
  });
  await linkBeneficiary(
    ctx,
    owner.principal,
    pass.id,
    {
      mode: 'test',
      ownerGeneration: pass.ownerGeneration,
      expectedUserId: owner.owner.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const request = await first<{ id: string }>(
    db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [pass.id],
  );
  if (!request) throw new Error('Missing request');
  const notice = await profileDecisionNotice(ctx, owner.principal, request.id);
  await decideProfileRequest(
    ctx,
    owner.principal,
    request.id,
    { operation: 'decline', expectedRevision: notice.revision, noticeDigest: notice.noticeDigest },
    key(),
  );
  const staff = await kit.staff('desk', 'Desk');
  await run(db, 'UPDATE scan_staff SET identify=1 WHERE id=?', [staff.id]);
  const scanner = await kit.scanner({
    mode: 'test',
    templateIds: [tpl],
    settings: { staffSignIn: true },
  });
  const sessionId = ctx.ids.id();
  await run(
    db,
    `INSERT INTO scanning_sessions(id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
    SELECT ?,org_id,mode,'Front desk','active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ templateIds: [tpl] }), scanner.id],
  );
  await run(
    db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT id,?,org_id,mode,'desk','desk','{}' FROM scanners WHERE id=?`,
    [sessionId, scanner.id],
  );
  expect(
    (await kit.post(scanner.headers, '/staff', { staffId: staff.id, pin: staff.pin })).status,
  ).toBe(200);
  const challengeBody = {
    idempotencyKey: key(),
    actionId: 'check_in',
    selectedPassId: pass.id,
    admissionOperationKey: key(),
  };
  expect((await kit.post(scanner.headers, '/profile-desk/challenge', challengeBody)).status).toBe(
    403,
  );
  await run(
    db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
    [pass.orgId, staff.id],
  );
  const stale = await kit.post(scanner.headers, '/profile-desk/challenge', challengeBody);
  expect(stale.status).toBe(200);
  await run(
    db,
    "UPDATE profile_desk_permissions SET revision=revision+1 WHERE org_id=? AND mode='test' AND staff_id=?",
    [pass.orgId, staff.id],
  );
  expect((await kit.post(scanner.headers, '/profile-desk/challenge', challengeBody)).status).toBe(
    409,
  );
  challengeBody.idempotencyKey = key();
  const abandonedBody = { ...challengeBody, idempotencyKey: key() };
  const abandoned = (await (
    await kit.post(scanner.headers, '/profile-desk/challenge', abandonedBody)
  ).json()) as { challengeId: string; locator: string };
  const cancelPending = { challengeId: abandoned.challengeId, idempotencyKey: key() };
  expect(
    (await kit.post(scanner.headers, '/profile-desk/challenge/cancel', cancelPending)).status,
  ).toBe(200);
  expect(
    (await kit.post(scanner.headers, '/profile-desk/challenge/cancel', cancelPending)).status,
  ).toBe(200);
  await expect(
    previewDeskHandoff(ctx, owner.principal, request.id, abandoned.locator),
  ).rejects.toMatchObject({ status: 404 });
  const result = await kit.post(scanner.headers, '/profile-desk/challenge', challengeBody);
  expect(result.status).toBe(200);
  const challenge = (await result.json()) as {
    challengeId: string;
    locator: string;
    expiresAt: number;
  };
  expect(
    await (await kit.post(scanner.headers, '/profile-desk/challenge', challengeBody)).json(),
  ).toEqual(challenge);
  expect(
    (
      await kit.post(scanner.headers, '/profile-desk/open', {
        challengeId: challenge.challengeId,
        idempotencyKey: key(),
      })
    ).status,
  ).toBe(404);
  await expect(
    previewDeskHandoff(ctx, other.principal, request.id, challenge.locator),
  ).rejects.toMatchObject({ status: 404 });
  const preview = await previewDeskHandoff(ctx, owner.principal, request.id, challenge.locator);
  expect(preview.site).toBe('Front desk');
  const input = {
    locator: challenge.locator,
    challengeId: preview.challengeId,
    expectedRevision: preview.requestRevision,
    noticeDigest: preview.noticeDigest,
  };
  expect(await authorizeDeskHandoff(ctx, owner.principal, request.id, input)).toEqual({
    ok: true,
    expiresAt: challenge.expiresAt,
  });
  const operation = { challengeId: challenge.challengeId, idempotencyKey: key() };
  const opened = await kit.post(scanner.headers, '/profile-desk/open', operation);
  expect(opened.status).toBe(200);
  const receipt = (await opened.json()) as {
    caseId: string;
    presentationId: string;
    revision: number;
  };
  expect(receipt).toMatchObject({ revision: 1, choices: ['reset', 'skip'] });
  expect(await (await kit.post(scanner.headers, '/profile-desk/open', operation)).json()).toEqual(
    receipt,
  );
  expect(
    (await kit.post(scanner.headers, '/profile-desk/open', { ...operation, idempotencyKey: key() }))
      .status,
  ).toBe(404);
  const resolve = {
    caseId: receipt.caseId,
    presentationId: receipt.presentationId,
    expectedRevision: receipt.revision,
    idempotencyKey: key(),
    choice: { action: 'reset', reason: 'reconsider' },
  };
  const response = await kit.post(scanner.headers, '/profile-desk/resolve', resolve);
  expect(response.status).toBe(200);
  const resolution = await response.json();
  expect(resolution).toMatchObject({ step: 'reopen', revision: 2 });
  expect(await (await kit.post(scanner.headers, '/profile-desk/resolve', resolve)).json()).toEqual(
    resolution,
  );
  const resetPreview = await previewReset(ctx, owner.principal, request.id);
  const resetInput = {
    invitationId: resetPreview.invitationId,
    expectedRevision: resetPreview.revision,
    noticeDigest: resetPreview.noticeDigest,
  };
  const idempotencyKey = key();
  const approval = await approveReset(ctx, owner.principal, request.id, resetInput, idempotencyKey);
  expect(await approveReset(ctx, owner.principal, request.id, resetInput, idempotencyKey)).toEqual(
    approval,
  );
  expect(
    await first(db, 'SELECT state FROM profile_reset_invitations WHERE id=?', [
      resetPreview.invitationId,
    ]),
  ).toEqual({ state: 'approved' });
  expect(
    await first(
      db,
      'SELECT suppressed,required_lock FROM profile_checks WHERE subject_id=(SELECT subject_id FROM profile_requests WHERE id=?)',
      [request.id],
    ),
  ).toEqual({ suppressed: 1, required_lock: 1 });
  expect(await first(db, 'SELECT COUNT(*) AS n FROM profile_access_events')).toEqual({ n: 0 });
  const [firstView, secondView] = await Promise.all([
    kit.post(scanner.headers, '/profile-desk/reset-view', {
      invitationId: resetPreview.invitationId,
    }),
    kit.post(scanner.headers, '/profile-desk/reset-view', {
      invitationId: resetPreview.invitationId,
    }),
  ]);
  expect(firstView.status).toBe(200);
  expect(secondView.status).toBe(200);
  const views = (await Promise.all([firstView.json(), secondView.json()])) as {
    step: string;
    receiptId: string;
  }[];
  expect(views.map((v) => v.step).sort()).toEqual(['display', 'viewed']);
  const view = views.find((v) => v.step === 'display');
  if (!view) throw new Error('Missing view');
  const outcomeInput = {
    invitationId: resetPreview.invitationId,
    receiptId: view.receiptId,
    outcome: 'matched',
    idempotencyKey: key(),
  };
  const [outcome, repeatOutcome] = await Promise.all([
    kit.post(scanner.headers, '/profile-desk/reset-outcome', outcomeInput),
    kit.post(scanner.headers, '/profile-desk/reset-outcome', outcomeInput),
  ]);
  expect(outcome.status, JSON.stringify(await outcome.clone().json())).toBe(200);
  expect(repeatOutcome.status, JSON.stringify(await repeatOutcome.clone().json())).toBe(200);
  const continuation = (await outcome.json()) as { step: string; continuation: string };
  expect(continuation.step).toBe('continue');
  expect(await repeatOutcome.json()).toEqual(continuation);
  const act = {
    input: { code: await kit.codeOf(pass.id), method: 'camera' },
    actionId: 'check_in',
    idempotencyKey: challengeBody.admissionOperationKey,
    clientTs: kit.clock.now(),
    continuation: continuation.continuation,
  };
  expect(
    (await kit.post(scanner.headers, '/actions', { ...act, idempotencyKey: key() })).status,
  ).toBe(409);
  const admitted = await kit.post(scanner.headers, '/actions', act);
  expect(admitted.status, JSON.stringify(await admitted.clone().json())).toBe(200);
  expect(
    await first(db, 'SELECT state FROM profile_reset_invitations WHERE id=?', [
      resetPreview.invitationId,
    ]),
  ).toEqual({ state: 'used' });
  expect(
    await first(
      db,
      'SELECT suppressed,required_lock FROM profile_checks WHERE subject_id=(SELECT subject_id FROM profile_requests WHERE id=?)',
      [request.id],
    ),
  ).toEqual({ suppressed: 1, required_lock: 1 });
  const { etag } = await profilePrivacy(ctx, owner.principal);
  await updateProfilePrivacy(
    ctx,
    owner.principal,
    { expectedUserId: owner.owner.id, status: 'erased' },
    etag,
  );
  expect(
    await first(db, 'SELECT id FROM profile_reset_views WHERE invitation_id=?', [
      resetPreview.invitationId,
    ]),
  ).toBeNull();
  expect(
    await first(db, 'SELECT id FROM profile_reset_approvals WHERE invitation_id=?', [
      resetPreview.invitationId,
    ]),
  ).toBeNull();
  expect(
    await first(db, 'SELECT id FROM profile_reset_invitations WHERE id=?', [
      resetPreview.invitationId,
    ]),
  ).toBeNull();
  expect(
    await first(db, 'SELECT id FROM scans WHERE idempotency_key=?', [act.idempotencyKey]),
  ).not.toBeNull();
});
