import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { key, setupScanKit } from '../scan/test-kit.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from './desk-proof.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from './service-relationships.ts';

async function deskFixture() {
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
  async function decline() {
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
      {
        operation: 'decline',
        expectedRevision: notice.revision,
        noticeDigest: notice.noticeDigest,
      },
      key(),
    );
    return { pass, request };
  }
  const { pass, request } = await decline();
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
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,0,1)",
    [pass.orgId, staff.id],
  );
  return { kit, scanner, challengeBody, owner, other, pass, staff, request, decline, ctx, db };
}

it('opens only on the originating staff device after the exact beneficiary authorizes a fresh handoff', async () => {
  const { kit, scanner, challengeBody, owner, other, pass, staff, request, ctx, db } =
    await deskFixture();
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
  expect(receipt).toMatchObject({ revision: 1, choices: ['reset'] });
  expect(await (await kit.post(scanner.headers, '/profile-desk/open', operation)).json()).toEqual(
    receipt,
  );
  expect(
    (await kit.post(scanner.headers, '/profile-desk/open', { ...operation, idempotencyKey: key() }))
      .status,
  ).toBe(404);
  const status = await kit.post(scanner.headers, '/profile-desk/receipt', {
    receiptFor: operation.idempotencyKey,
    idempotencyKey: key(),
  });
  expect(await status.json()).toEqual({ state: 'open', revision: 1 });
  const cancellation = {
    caseId: receipt.caseId,
    presentationId: receipt.presentationId,
    expectedRevision: receipt.revision,
    idempotencyKey: key(),
  };
  const cancelled = await kit.post(scanner.headers, '/profile-desk/cancel', cancellation);
  expect(cancelled.status).toBe(200);
  expect(await cancelled.json()).toMatchObject({ state: 'cancelled', revision: 2 });
  expect(
    await (await kit.post(scanner.headers, '/profile-desk/cancel', cancellation)).json(),
  ).toMatchObject({ state: 'cancelled', revision: 2 });
  expect((await kit.post(scanner.headers, '/profile-desk/open', operation)).status).toBe(404);
  expect(
    await first(db, 'SELECT COUNT(*) AS n FROM profile_desk_cases WHERE id=?', [receipt.caseId]),
  ).toEqual({ n: 1 });
  expect(
    await first(db, 'SELECT COUNT(*) AS n FROM profile_access_events WHERE pass_id=?', [pass.id]),
  ).toEqual({ n: 0 });
});

it.each(['preview', 'confirmation'])(
  'keeps the selected pass through %s when its owner has two declines',
  async (phase) => {
    const { kit, scanner, challengeBody, owner, request, decline, ctx, db } = await deskFixture();
    const second = await decline();
    const result = await kit.post(scanner.headers, '/profile-desk/challenge', challengeBody);
    expect(result.status).toBe(200);
    const challenge = (await result.json()) as {
      challengeId: string;
      locator: string;
      expiresAt: number;
    };
    const wrongPass = await kit.post(scanner.headers, '/profile-desk/challenge', {
      ...challengeBody,
      selectedPassId: second.pass.id,
    });
    expect(wrongPass.status).toBe(409);
    if (phase === 'preview') {
      await expect(
        previewDeskHandoff(ctx, owner.principal, second.request.id, challenge.locator),
      ).rejects.toMatchObject({ status: 404 });
    }
    const preview = await previewDeskHandoff(ctx, owner.principal, request.id, challenge.locator);
    expect(preview.site).toBe('Front desk');
    const input = {
      locator: challenge.locator,
      challengeId: preview.challengeId,
      expectedRevision: preview.requestRevision,
      noticeDigest: preview.noticeDigest,
    };
    if (phase === 'confirmation') {
      await expect(
        authorizeDeskHandoff(ctx, owner.principal, second.request.id, input),
      ).rejects.toMatchObject({ status: 404 });
    }
    expect(
      await first(db, 'SELECT COUNT(*) AS n FROM profile_desk_proofs WHERE challenge_id=?', [
        challenge.challengeId,
      ]),
    ).toEqual({ n: 0 });
    expect(await authorizeDeskHandoff(ctx, owner.principal, request.id, input)).toEqual({
      ok: true,
      expiresAt: challenge.expiresAt,
    });
    expect(
      await first(db, 'SELECT pass_id AS id FROM profile_desk_proofs WHERE challenge_id=?', [
        challenge.challengeId,
      ]),
    ).toEqual({
      id: challengeBody.selectedPassId,
    });
  },
);
