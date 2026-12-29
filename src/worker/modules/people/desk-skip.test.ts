import { expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { key, setupScanKit } from '../scan/test-kit.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from './desk-proof.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from './service-relationships.ts';

it('allows one reviewed operation-bound skip without releasing profile fields', async () => {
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
    choice: { action: 'skip', reason: 'checked_in_person' },
  };
  const otherStaff = await makeScanStaff(kit.fx, {
    orgId: pass.orgId,
    role: 'desk',
    name: 'Other desk',
    pin: '724183',
  });
  const otherDesk = await kit.scanner({
    mode: 'test',
    templateIds: [tpl],
    settings: { staffSignIn: true },
  });
  await run(
    db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT id,?,org_id,mode,'desk','desk','{}' FROM scanners WHERE id=?`,
    [sessionId, otherDesk.id],
  );
  expect(
    (await kit.post(otherDesk.headers, '/staff', { staffId: otherStaff.id, pin: otherStaff.pin }))
      .status,
  ).toBe(200);
  await run(
    db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
    [pass.orgId, otherStaff.id],
  );
  for (const [device, input] of [
    [otherDesk, resolve],
    [scanner, { ...resolve, expectedRevision: receipt.revision + 1 }],
    [scanner, { ...resolve, presentationId: ctx.ids.id() }],
  ] as const) {
    const refused = await kit.post(device.headers, '/profile-desk/resolve', input);
    expect([404, 409]).toContain(refused.status);
  }
  expect(
    await first(db, 'SELECT count(*) AS n FROM profile_desk_events WHERE case_id=?', [
      receipt.caseId,
    ]),
  ).toEqual({ n: 0 });
  const response = await kit.post(scanner.headers, '/profile-desk/resolve', resolve);
  expect(response.status).toBe(200);
  const resolution = (await response.json()) as {
    step: string;
    continuation: string;
    revision: number;
  };
  expect(resolution).toMatchObject({ step: 'continue', revision: 2 });
  expect(await (await kit.post(scanner.headers, '/profile-desk/resolve', resolve)).json()).toEqual(
    resolution,
  );
  expect(
    await first(db, 'SELECT count(*) AS n FROM profile_desk_events WHERE case_id=?', [
      receipt.caseId,
    ]),
  ).toEqual({ n: 1 });
  const stored = await first<{ expires_at: number; used_at: number | null }>(
    db,
    'SELECT expires_at,used_at FROM profile_check_exceptions WHERE id=?',
    [resolution.continuation],
  );
  expect(stored?.expires_at).toBeLessThanOrEqual(challenge.expiresAt);
  expect(stored?.used_at).toBeNull();
  const act = {
    input: { code: await kit.codeOf(pass.id), method: 'camera' },
    actionId: 'check_in',
    idempotencyKey: challengeBody.admissionOperationKey,
    clientTs: kit.clock.now(),
    continuation: resolution.continuation,
  };
  expect(
    (await kit.post(scanner.headers, '/actions', { ...act, idempotencyKey: key() })).status,
  ).toBe(409);
  const admitted = await kit.post(scanner.headers, '/actions', act);
  expect(admitted.status, JSON.stringify(await admitted.clone().json())).toBe(200);
  expect(await admitted.json()).toMatchObject({ kind: 'ok' });
  expect(
    await first(db, 'SELECT used_at FROM profile_check_exceptions WHERE id=?', [
      resolution.continuation,
    ]),
  ).toEqual({ used_at: kit.clock.now() });
  expect(await first(db, 'SELECT COUNT(*) AS n FROM profile_access_events')).toEqual({ n: 0 });
  expect(
    await first(db, 'SELECT suppressed FROM profile_checks WHERE family_id=?', [policy.familyId]),
  ).toEqual({ suppressed: 1 });
});
