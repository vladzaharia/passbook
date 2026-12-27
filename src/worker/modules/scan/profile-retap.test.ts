import { expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { PresentationReceiptSchema } from '../../../shared/contracts/scan-credentials.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { policy, values } from '../people/card-only-test-fixtures.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { protectedTap } from './presentation-test-fixtures.ts';
import { key } from './test-kit.ts';

async function heldReview(temporary = false) {
  const f = await protectedTap({
    ...policy,
    deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: 2_000_000_000_000 },
  });
  const requester = await first<{ staff_id: string }>(
    f.db,
    'SELECT staff_id FROM scanners WHERE id=?',
    [f.scanner.id],
  );
  if (!requester) throw new Error('Missing staff');
  await run(
    f.db,
    "INSERT INTO settings (scope,key,value,updated_at) VALUES (?, 'scan.badges.enabled', 'true', 1)",
    [`org:${f.pass.orgId}`],
  );
  expect(
    (await f.kit.post(f.scanner.headers, '/staff', { staffId: requester.staff_id, pin: '467258' }))
      .status,
  ).toBe(200);
  await run(
    f.db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,may_card,revision) VALUES (?,'test',?,1,1,1,1,1)",
    [f.pass.orgId, requester.staff_id],
  );
  const original = { ...f.operation, actionId: 'auto' };
  const review = { actionId: 'check_in', idempotencyKey: key() };
  async function present(operation: typeof f.operation, counter: number) {
    const issued = await f.post('/intent', operation);
    expect(issued.status, await issued.clone().text()).toBe(200);
    const reserved = await f.post('', {
      intent: await issued.json(),
      evidence: await f.nextEvidence(counter),
    });
    expect(reserved.status, await reserved.clone().text()).toBe(200);
    return PresentationReceiptSchema.parse(await reserved.json()).presentation;
  }
  const presentation = await present(original, 2);
  const check = await f.preflight(f.scanner.headers, { ...original, input: { presentation } });
  expect(check.status, await check.clone().text()).toBe(200);
  const step = ProfilePreflightResultSchema.parse(await check.json());
  if (step.step !== 'review') throw new Error('Expected review');
  if (temporary) {
    const response = await f.kit.post(
      f.scanner.headers,
      `/profile-checks/${step.request.attemptId}/customer`,
      {
        operation: 'decline',
        termsDigest: step.request.termsDigest,
      },
    );
    expect(response.status, await response.clone().text()).toBe(200);
  } else await f.decide('decline');
  const opened = await f.kit.post(f.scanner.headers, '/approvals/override', {
    kind: 'profile',
    request: { attemptId: step.request.attemptId, idempotencyKey: review.idempotencyKey },
  });
  expect(opened.status, await opened.clone().text()).toBe(200);
  const { challenge: overrideId } = (await opened.json()) as { challenge: string };
  // Fixture a completed badge-and-personal-PIN grant; badge verification has separate tests.
  const manager = await makeScanStaff(f.kit.fx, {
    orgId: f.pass.orgId,
    role: 'manager',
    pin: '937254',
  });
  const badge = await f.kit.scanPass(f.tpl, {}, { mode: 'test' });
  const badgeId = f.ctx.ids.id();
  const now = f.ctx.clock.now();
  await run(
    f.db,
    "INSERT INTO scan_staff_badges(id,org_id,mode,staff_id,pass_id,created_at) VALUES (?,?,'test',?,?,?)",
    [badgeId, f.pass.orgId, manager.id, badge.id, now],
  );
  await run(
    f.db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,may_card,revision) VALUES (?,'test',?,1,1,1,1,1)",
    [f.pass.orgId, manager.id],
  );
  const facts = await first<{
    auth_epoch: number;
    config_revision: number;
    credential_generation: number;
    lifecycle_generation: number;
  }>(
    f.db,
    'SELECT s.auth_epoch,o.config_revision,p.credential_generation,p.lifecycle_generation FROM scan_staff s JOIN orgs o ON o.id=s.org_id JOIN passes p ON p.id=? WHERE s.id=?',
    [badge.id, manager.id],
  );
  if (!facts) throw new Error('Missing manager facts');
  await run(
    f.db,
    `UPDATE scan_overrides SET state='granted',approver_staff_id=?,approver_badge_id=?,approver_auth_epoch=?,
    approver_pass_id=?,approver_credential_gen=?,approver_lifecycle_gen=?,factor='rolling',pin_kind='personal',decided_level='high',
    config_revision=?,granted_at=?,grant_expires_at=? WHERE id=?`,
    [
      manager.id,
      badgeId,
      facts.auth_epoch,
      badge.id,
      facts.credential_generation,
      facts.lifecycle_generation,
      facts.config_revision,
      now,
      now + 60_000,
      overrideId,
    ],
  );
  const challengeRequest = () =>
    f.kit.post(f.scanner.headers, '/profile-desk/challenge', {
      approval: { overrideId },
      actionId: 'check_in',
      admissionOperationKey: f.body.idempotencyKey,
      idempotencyKey: key(),
    });
  const early = await challengeRequest();
  expect([403, 404, 409]).toContain(early.status);
  expect(await early.text()).not.toContain('locator');
  f.kit.clock.advance(20);
  const second = await present(review, 3);
  return {
    f,
    review,
    overrideId,
    present,
    presentation,
    proof: { presentation: second },
    challengeRequest,
  };
}
async function authorized(temporary = false) {
  const held = await heldReview(temporary);
  const { f, challengeRequest, overrideId } = held;
  const handoff = await challengeRequest();
  expect(handoff.status, await handoff.clone().text()).toBe(200);
  const challenge = (await handoff.json()) as { challengeId: string; locator: string };
  const preview = await previewDeskHandoff(
    f.ctx,
    f.owner.principal,
    f.request.id,
    challenge.locator,
  );
  await authorizeDeskHandoff(f.ctx, f.owner.principal, f.request.id, {
    locator: challenge.locator,
    challengeId: preview.challengeId,
    expectedRevision: preview.requestRevision,
    noticeDigest: preview.noticeDigest,
  });
  const openInput = {
    challengeId: challenge.challengeId,
    approval: { overrideId },
    idempotencyKey: key(),
  };
  expect(
    (
      await f.kit.post(f.scanner.headers, '/profile-desk/open', {
        challengeId: challenge.challengeId,
        idempotencyKey: key(),
      })
    ).status,
  ).toBe(404);
  const open = await f.kit.post(f.scanner.headers, '/profile-desk/open', openInput);
  expect(open.status, await open.clone().text()).toBe(200);
  const caseInfo = (await open.json()) as {
    choices: string[];
    caseId: string;
    presentationId: string;
    revision: number;
  };
  expect(
    await (await f.kit.post(f.scanner.headers, '/profile-desk/open', openInput)).json(),
  ).toEqual(caseInfo);
  const decisionInput = {
    caseId: caseInfo.caseId,
    presentationId: caseInfo.presentationId,
    expectedRevision: caseInfo.revision,
    idempotencyKey: key(),
    choice: { action: 'skip', reason: 'checked_in_person' },
  };
  const choose = () => f.kit.post(f.scanner.headers, '/profile-desk/resolve', decisionInput);
  return { ...held, choose, caseInfo };
}
it('links an automatic admission to a later tap of the same card, and commits both reservations with one skip', async () => {
  const { f, presentation, review, choose } = await authorized();
  const resolution = await choose();
  expect(resolution.status, await resolution.clone().text()).toBe(200);
  const { continuation } = await resolution.json<{ continuation: string }>();
  const redeem = () =>
    f.post('/redeem', { idempotencyKey: f.operation.idempotencyKey, presentation, continuation });
  const firstUse = await redeem();
  expect(firstUse.status, await firstUse.clone().text()).toBe(200);
  const result = await firstUse.json<{ scanId: string }>();
  expect(result).toMatchObject({ kind: 'ok', replay: false });
  expect(await (await redeem()).json()).toMatchObject({
    kind: 'ok',
    replay: true,
    scanId: result.scanId,
  });
  expect(await (await f.status()).json()).toMatchObject({ state: 'used' });
  expect(
    await (await f.post('/status', { idempotencyKey: review.idempotencyKey })).json(),
  ).toMatchObject({ state: 'used' });
  expect(await f.counter()).toEqual({ ctr: 3 });
});
it('stops a review if a later read supersedes its counter before opening', async () => {
  const { f, challengeRequest, present } = await heldReview();
  await present({ actionId: 'check_in', idempotencyKey: key() }, 4);
  expect((await challengeRequest()).status).not.toBe(200);
  expect(await f.counter()).toEqual({ ctr: 4 });
});
it('refuses a cancelled retap at the decision boundary', async () => {
  const { f, proof, choose } = await authorized();
  expect((await f.post('/cancel', proof)).status).toBe(200);
  expect((await choose()).status).not.toBe(200);
  expect(
    await first(f.db, 'SELECT id FROM profile_check_exceptions WHERE pass_id=?', [f.pass.id]),
  ).toBeNull();
});
it.each([false, true])(
  'lets the customer add only volunteered card details after a refusal (temporary: %s)',
  async (temporary) => {
    const { f, review, presentation, proof, caseInfo, choose } = await authorized(temporary);
    expect(caseInfo.choices).toContain('card');
    const input = {
      caseId: caseInfo.caseId,
      presentationId: caseInfo.presentationId,
      expectedRevision: caseInfo.revision,
      idempotencyKey: review.idempotencyKey,
      evidence: { kind: 'sun', presentation: proof.presentation },
    };
    const card = (kind: string, body: object) =>
      f.kit.post(f.scanner.headers, `/profile-desk/card-only/${kind}`, body);
    expect(
      (await card('preview', { ...input, evidence: { kind: 'basic', uid: '04AABBCCDDEE01' } }))
        .status,
    ).toBe(409);
    expect(
      (await card('preview', { ...input, evidence: { kind: 'sun', presentation } })).status,
    ).toBe(409);
    const reply = await card('preview', input);
    expect(reply.status, await reply.clone().text()).toBe(200);
    const notice = await reply.json<{ presentation: string }>();
    const save = await card('save', {
      ...input,
      presentation: notice.presentation,
      volunteered: true,
      values,
    });
    expect(save.status, await save.clone().text()).toBe(200);
    const { continuation } = await save.json<{ continuation: string }>();
    expect((await choose()).status).not.toBe(200);
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM profile_card_details WHERE pass_id=?', [
        f.pass.id,
      ]),
    ).toEqual({ n: 1 });
    const admission = await f.post('/redeem', {
      idempotencyKey: f.operation.idempotencyKey,
      presentation,
      continuation,
    });
    expect(admission.status, await admission.clone().text()).toBe(200);
    expect(await admission.json()).toMatchObject({ kind: 'ok' });
    expect(await (await f.status()).json()).toMatchObject({ state: 'used' });
    expect(await f.counter()).toEqual({ ctr: 3 });
  },
);
