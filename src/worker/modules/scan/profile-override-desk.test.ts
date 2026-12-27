import { expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

it.each(['current', 'revoked'] as const)(
  'binds a manager-approved case to the customer handoff (%s)',
  async (permissionState) => {
    const f = await fixture(true, true, {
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
      (
        await f.kit.post(f.scanner.headers, '/staff', {
          staffId: requester.staff_id,
          pin: '467258',
        })
      ).status,
    ).toBe(200);
    await run(
      f.db,
      "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
      [f.pass.orgId, requester.staff_id],
    );
    const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
    if (step.step !== 'review') throw new Error('Expected review');
    await f.decide('decline');
    const opened = await f.kit.post(f.scanner.headers, '/approvals/override', {
      kind: 'profile',
      request: { attemptId: step.request.attemptId, idempotencyKey: key() },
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
      "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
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
    const handoff = await f.kit.post(f.scanner.headers, '/profile-desk/challenge', {
      approval: { overrideId },
      actionId: 'check_in',
      admissionOperationKey: f.body.idempotencyKey,
      idempotencyKey: key(),
    });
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
    if (permissionState === 'revoked') {
      await run(
        f.db,
        'UPDATE profile_desk_permissions SET may_skip=0, revision=revision+1 WHERE org_id=? AND staff_id=?',
        [f.pass.orgId, manager.id],
      );
      const denied = await f.kit.post(f.scanner.headers, '/profile-desk/resolve', decisionInput);
      expect(denied.status).not.toBe(200);
      expect(
        await first(f.db, 'SELECT state FROM profile_desk_cases WHERE id=?', [caseInfo.caseId]),
      ).toEqual({ state: 'open' });
      expect(
        await first(f.db, 'SELECT state FROM profile_override_approvals WHERE override_id=?', [
          overrideId,
        ]),
      ).toEqual({ state: 'opened' });
      return;
    }
    const decision = await f.kit.post(f.scanner.headers, '/profile-desk/resolve', decisionInput);
    expect(decision.status, await decision.clone().text()).toBe(200);
    const { continuation } = await decision.json<{ continuation: string }>();
    const admission = { ...f.body, continuation, clientTs: f.kit.clock.now() };
    expect(
      (
        await f.kit.post(f.scanner.headers, '/actions', {
          ...admission,
          input: { method: 'manual', passId: f.pass.id },
        })
      ).status,
    ).toBe(409);
    const checkIn = await f.kit.post(f.scanner.headers, '/actions', admission);
    expect(checkIn.status, await checkIn.clone().text()).toBe(200);
    const { scanId } = await checkIn.json<{ scanId: string }>();
    expect(await (await f.kit.post(f.scanner.headers, '/actions', admission)).json()).toMatchObject(
      { kind: 'ok', scanId, replay: true },
    );
    expect(await first(f.db, 'SELECT state FROM scan_overrides WHERE id=?', [overrideId])).toEqual({
      state: 'used',
    });
    expect(
      await first(f.db, 'SELECT state FROM profile_override_approvals WHERE override_id=?', [
        overrideId,
      ]),
    ).toEqual({ state: 'used' });
  },
);
