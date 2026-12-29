import { expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { finishTemporaryReset } from './repo-profile-override-reset-test-fixture.ts';
import { hashBadgePin } from './staff-pin-hash.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { key } from './test-kit.ts';

it.each([
  'current',
  'revoked',
  'temporary',
  'temporary-fresh',
  'temporary-revoked',
  'temporary-first-scan',
  'temporary-first-scan-fresh',
  'temporary-reset',
  'temporary-reset-session-revoked',
] as const)(
  'binds a manager-approved case to the customer handoff (%s)',
  async (permissionState) => {
    const reset = permissionState.startsWith('temporary-reset');
    const f = await fixture(
      true,
      true,
      {
        deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: 2_000_000_000_000 },
      },
      undefined,
      { askAt: permissionState.includes('first-scan') ? 'first_scan' : 'when_added' },
    );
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
    const other = await f.device();
    const manager = await first<{ id: string }>(
      f.db,
      'SELECT staff_id AS id FROM scanners WHERE id=?',
      [other.id],
    );
    if (!manager) throw new Error('Missing responding manager');
    const now = f.ctx.clock.now();
    const keyset = await sunKeyset(f.kit, f.pass.orgId, { mode: 'test' });
    const pin = '937254';
    const badgeRead = async (staffId: string, uid: string) => {
      const badge = await f.kit.scanPass(f.tpl, {}, { mode: 'test' });
      const { bindingId } = await enrolledSunTag(f.kit, keyset, uid, badge, 1);
      const badgeId = f.ctx.ids.id();
      const version = macKeyVersion(f.kit.env);
      await run(
        f.db,
        'UPDATE scan_staff SET badge_pin_hash=?,badge_pin_set_at=?,badge_pin_mac_version=? WHERE id=?',
        [await hashBadgePin(f.kit.env, staffId, pin, version), now, version, staffId],
      );
      await run(
        f.db,
        "INSERT INTO scan_staff_badges(id,org_id,mode,staff_id,pass_id,created_at) VALUES (?,?,'test',?,?,?)",
        [badgeId, f.pass.orgId, staffId, badge.id, now + 1],
      );
      await run(
        f.db,
        "INSERT INTO scan_staff_badge_tags(badge_id,binding_id,org_id,mode,created_at) VALUES (?,?,?,'test',?)",
        [badgeId, bindingId, f.pass.orgId, now + 1],
      );
      return { read: { method: 'nfc', tag: await sunTap(keyset, uid, 2) } };
    };
    await run(
      f.db,
      "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
      [f.pass.orgId, manager.id],
    );

    const ownBadge = await badgeRead(requester.staff_id, '04AABBCCDDEE11');
    const read = await badgeRead(manager.id, '04AABBCCDDEE22');
    expect(
      (await f.kit.post(other.headers, '/staff', { staffId: manager.id, pin: '467259' })).status,
    ).toBe(200);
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
    f.kit.clock.advance(1000);
    const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
    if (step.step !== 'review') throw new Error('Expected review');
    let attemptId = step.request.attemptId;
    if (permissionState.startsWith('temporary')) {
      const declined = await f.kit.post(
        f.scanner.headers,
        `/profile-checks/${attemptId}/customer`,
        {
          operation: 'decline',
          termsDigest: step.request.termsDigest,
        },
      );
      expect(declined.status, await declined.clone().text()).toBe(200);
      if (permissionState.endsWith('fresh')) {
        const foreign = ProfilePreflightResultSchema.parse(
          await (
            await f.preflight(other.headers, {
              ...f.body,
              idempotencyKey: key(),
            })
          ).json(),
        );
        expect(foreign).toEqual({ step: 'desk' });
        f.body.idempotencyKey = key();
        const next = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
        expect(next.step).toBe('desk');
        if (next.step !== 'desk' || !next.attemptId) throw new Error('Missing bounded referral');
        attemptId = next.attemptId;
      }
    } else await f.decide('decline');
    const opened = await f.kit.post(f.scanner.headers, '/approvals/override', {
      kind: 'profile',
      request: { attemptId, idempotencyKey: key() },
    });
    expect(opened.status, await opened.clone().text()).toBe(200);
    const { challenge: overrideId } = (await opened.json()) as { challenge: string };
    const call = await f.kit.post(f.scanner.headers, '/help', {
      kind: 'help',
      topic: 'scanner_help',
      idempotencyKey: key(),
    });
    expect(call.status, await call.clone().text()).toBe(200);
    const { request } = (await call.json()) as { request: { id: string; version: number } };
    const claimed = await f.kit.post(other.headers, `/help/${request.id}/claim`, {
      version: request.version,
    });
    expect(claimed.status, await claimed.clone().text()).toBe(200);
    const detail = await claimed.text();
    expect(JSON.parse(detail)).toMatchObject({ state: 'claimed' });
    for (const privateValue of [step.request.attemptId, f.request.id, f.pass.id, f.body.input.code])
      expect(detail).not.toContain(privateValue);
    expect(
      (
        await f.kit.post(other.headers, `/help/${request.id}/resolve`, {
          outcome: 'approved',
          version: request.version + 1,
          idempotencyKey: key(),
        })
      ).status,
    ).not.toBe(200);
    const confirm = (body: object, headers = f.scanner.headers) =>
      f.kit.post(headers, `/approvals/override/${overrideId}`, body);
    expect((await confirm(ownBadge)).status).not.toBe(200);
    expect((await confirm(read, other.headers)).status).not.toBe(200);
    const challengeResponse = await confirm(read);
    expect(challengeResponse.status, await challengeResponse.clone().text()).toBe(401);
    expect(await challengeResponse.json()).toMatchObject({
      challenge: overrideId,
      code: 'BADGE_PIN_REQUIRED',
    });
    expect(await (await confirm({ challenge: overrideId, pin: '111111' })).json()).toMatchObject({
      code: 'PIN_INVALID',
    });
    expect(await first(f.db, 'SELECT state FROM scan_overrides WHERE id=?', [overrideId])).toEqual({
      state: 'pin',
    });
    const approved = await confirm({ challenge: overrideId, pin });
    expect(approved.status, await approved.clone().text()).toBe(200);
    expect(await approved.json()).toMatchObject({ overrideId });
    expect((await confirm({ challenge: overrideId, pin })).status).not.toBe(200);
    expect(await first(f.db, 'SELECT COUNT(*) n FROM scans WHERE pass_id=?', [f.pass.id])).toEqual({
      n: 0,
    });
    const handoffInput = {
      approval: { overrideId },
      actionId: 'check_in',
      admissionOperationKey: f.body.idempotencyKey,
      idempotencyKey: key(),
    };
    expect(
      (await f.kit.post(other.headers, '/profile-desk/challenge', handoffInput)).status,
    ).not.toBe(200);
    const handoff = await f.kit.post(f.scanner.headers, '/profile-desk/challenge', handoffInput);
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
    expect((await f.kit.post(other.headers, '/profile-desk/open', openInput)).status).not.toBe(200);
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
    if (reset) {
      expect(caseInfo).toMatchObject({ choices: ['reset', 'skip'] });
      f.kit.env.PROFILE_PROMPTS_ENABLED = '0';
      try {
        const replay = await f.kit.post(f.scanner.headers, '/profile-desk/open', openInput);
        expect(replay.status).toBe(200);
        expect(await replay.json()).toEqual({ ...caseInfo, choices: ['skip'] });
      } finally {
        f.kit.env.PROFILE_PROMPTS_ENABLED = '1';
      }
    }
    const decisionInput = {
      caseId: caseInfo.caseId,
      presentationId: caseInfo.presentationId,
      expectedRevision: caseInfo.revision,
      idempotencyKey: key(),
      choice: reset
        ? { action: 'reset', reason: 'reconsider' }
        : { action: 'skip', reason: 'checked_in_person' },
    };
    if (permissionState === 'revoked' || permissionState === 'temporary-revoked') {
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
    expect(
      (await f.kit.post(other.headers, '/profile-desk/resolve', decisionInput)).status,
    ).not.toBe(200);
    const decision = await f.kit.post(f.scanner.headers, '/profile-desk/resolve', decisionInput);
    expect(decision.status, await decision.clone().text()).toBe(200);
    if (reset) {
      await finishTemporaryReset(
        f,
        decision,
        permissionState === 'temporary-reset-session-revoked',
      );
      return;
    }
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
    const wrong = await f.kit.scanPass(f.tpl, {}, { mode: 'test' });
    const wrongCode = await f.kit.codeOf(wrong.id);
    const uid = '04AABBCCDDEE33';
    await enrolledSunTag(f.kit, keyset, uid, wrong, 1);
    const wrongTag = await sunTap(keyset, uid, 2);
    const submit = (input: object, headers = f.scanner.headers) =>
      f.kit.post(headers, '/actions', { ...admission, input });
    expect((await submit(f.body.input, other.headers)).status).not.toBe(200);
    expect((await submit({ method: 'camera', code: wrongCode })).status).not.toBe(200);
    expect((await submit({ method: 'nfc', tag: wrongTag })).status).not.toBe(200);
    expect(
      await first(f.db, 'SELECT COUNT(*) n FROM scans WHERE pass_id IN (?,?)', [
        f.pass.id,
        wrong.id,
      ]),
    ).toEqual({ n: 0 });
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
