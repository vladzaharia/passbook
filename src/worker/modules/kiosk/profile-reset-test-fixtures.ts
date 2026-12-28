import { expect } from 'vitest';
import type { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { profileDecisionNotice } from '../people/decision.ts';
import { approveReset, previewReset } from '../people/reset-approval.ts';
import { beforeBatch } from '../scan/batch-interceptor-test-support.ts';
import type { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { RACE_GATE_WRITE } from '../scan/race-tags.ts';
import { sunTap } from '../scan/sun-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import type { pairKiosk } from './lookup-test-fixtures.ts';

export async function testKioskReset(
  f: Awaited<ReturnType<typeof protectedTap>>,
  kiosk: Awaited<ReturnType<typeof pairKiosk>>,
  manager: Awaited<ReturnType<typeof makeScanStaff>>,
  post: (path: string, body: object) => Promise<Response>,
  c: { caseId: string; presentationId: string; revision: number; choices: string[] },
  anonymous: boolean,
  stale?: 'origin' | 'target' | 'early' | 'kiosk' | 'expired' | 'views',
) {
  const checkOf = () =>
    first<{ suppressed: number }>(
      f.db,
      `SELECT checkrow.suppressed FROM profile_requests request
      JOIN pass_profile_policies policy ON policy.id=request.pass_policy_id AND policy.pass_id=request.pass_id
      JOIN profile_relationships relationship ON relationship.id=request.relationship_id AND relationship.pass_id=request.pass_id
      JOIN profile_checks checkrow ON checkrow.org_id=request.org_id AND checkrow.mode=request.mode
        AND checkrow.subject_id=relationship.subject_id AND checkrow.family_id=policy.family_id
        AND checkrow.recipient_id=json_extract(policy.terms_json,'$.recipientId') AND checkrow.action=policy.action
      WHERE request.id=?`,
      [f.request.id],
    );
  expect((await checkOf())?.suppressed ?? 0).toBe(anonymous ? 0 : 1);
  expect(c.choices).toContain('reset');
  const response = await post('/kiosk/staff/profile-desk/resolve', {
    caseId: c.caseId,
    presentationId: c.presentationId,
    expectedRevision: c.revision,
    idempotencyKey: key(),
    choice: { action: 'reset', reason: 'reconsider' },
  });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).toMatchObject({ step: 'reopen' });
  await run(
    f.db,
    'UPDATE scanners SET staff_id=NULL,staff_since=NULL,staff_seen_at=NULL WHERE id=?',
    [kiosk.id],
  );
  const notice = await profileDecisionNotice(f.ctx, f.owner.principal, f.request.id);
  expect(notice.resetPending).toBe(true);
  const preview = await previewReset(f.ctx, f.owner.principal, f.request.id);
  const decision = {
    invitationId: preview.invitationId,
    expectedRevision: preview.revision,
    noticeDigest: preview.noticeDigest,
  };
  const signed = await first<{ staff_id: string }>(
    f.db,
    'SELECT staff_id FROM scanners WHERE id=?',
    [f.scanner.id],
  );
  if (!signed?.staff_id) throw new Error('Missing target staff');
  await run(
    f.db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
    [f.pass.orgId, signed.staff_id],
  );
  const staffPost = (path: string, body: object) => f.kit.post(f.scanner.headers, path, body);
  async function reserve(counter: number, operation: string) {
    const intent = await staffPost('/presentations/intent', {
      actionId: 'auto',
      idempotencyKey: operation,
    });
    expect(intent.status, await intent.clone().text()).toBe(200);
    const tap = await staffPost('/presentations', {
      intent: await intent.json(),
      evidence: { kind: 'sun', tag: await sunTap(f.keyset, f.uid, counter) },
    });
    expect(tap.status, await tap.clone().text()).toBe(200);
    return (await tap.json()) as { presentation: string };
  }
  // Server reservation order is provable; it does not attest the RF capture instant.
  f.kit.clock.advance(1);
  const earlyKey = key();
  const earlyProof = stale === 'early' ? await reserve(3, earlyKey) : null;
  if (earlyProof) f.kit.clock.advance(1);
  await approveReset(f.ctx, f.owner.principal, f.request.id, decision, key());
  f.kit.clock.advance(1);
  if (earlyProof) {
    const tooEarly = await staffPost('/profile-desk/reset-target', {
      presentation: earlyProof.presentation,
      actionId: 'auto',
      idempotencyKey: earlyKey,
    });
    expect(tooEarly.status).toBe(409);
    expect(
      (await staffPost('/presentations/cancel', { presentation: earlyProof.presentation })).status,
    ).toBe(200);
  }
  const targetKey = key();
  const proof = await reserve(earlyProof ? 4 : 3, targetKey);
  const targetInput = {
    presentation: proof.presentation,
    actionId: 'auto',
    idempotencyKey: targetKey,
  };
  const other = await f.device(f.ctx.ids.id());
  expect(
    (await f.kit.post(other.headers, '/profile-desk/reset-target', targetInput)).status,
  ).not.toBe(200);
  await run(
    f.db,
    "UPDATE profile_desk_permissions SET may_reset=0,revision=revision+1 WHERE org_id=? AND mode='test' AND staff_id=?",
    [f.pass.orgId, signed.staff_id],
  );
  expect((await staffPost('/profile-desk/reset-target', targetInput)).status).not.toBe(200);
  await run(
    f.db,
    "UPDATE profile_desk_permissions SET may_reset=1,revision=revision+1 WHERE org_id=? AND mode='test' AND staff_id=?",
    [f.pass.orgId, signed.staff_id],
  );
  const bound = await staffPost('/profile-desk/reset-target', {
    presentation: proof.presentation,
    actionId: 'auto',
    idempotencyKey: targetKey,
  });
  expect(bound.status, await bound.clone().text()).toBe(200);
  expect(await bound.json()).toEqual({ invitationId: preview.invitationId, actionId: 'check_in' });
  const view = await staffPost('/profile-desk/reset-view', { invitationId: preview.invitationId });
  expect(view.status, await view.clone().text()).toBe(200);
  const display = (await view.json()) as { step: string; receiptId: string };
  expect(display.step).toBe('display');
  const outcome = await staffPost('/profile-desk/reset-outcome', {
    invitationId: preview.invitationId,
    receiptId: display.receiptId,
    outcome: 'matched',
    idempotencyKey: key(),
  });
  expect(outcome.status, await outcome.clone().text()).toBe(200);
  const continuation = (await outcome.json()) as { step: string; continuation: string };
  expect(continuation.step).toBe('continue');
  if (stale === 'kiosk')
    await run(f.db, 'UPDATE scanners SET paused_at=? WHERE id=?', [f.ctx.clock.now(), kiosk.id]);
  if (stale === 'expired') f.kit.clock.advance(60_001);
  if (stale === 'views') f.ctx.env.PROFILE_VIEWS_ENABLED = '0';
  const redeem = () =>
    staffPost('/presentations/redeem', {
      presentation: proof.presentation,
      continuation: continuation.continuation,
      idempotencyKey: targetKey,
    });
  const race =
    stale === 'origin' || stale === 'target'
      ? await beforeBatch(
          f.kit.env,
          RACE_GATE_WRITE,
          (db) =>
            run(
              db,
              "UPDATE profile_desk_permissions SET revision=revision+1 WHERE org_id=? AND mode='test' AND staff_id=?",
              [f.pass.orgId, stale === 'origin' ? manager.id : signed.staff_id],
            ),
          redeem,
        )
      : null;
  if (race) expect(race.fired).toBe(true);
  const admitted = race ? race.result : await redeem();
  if (stale && stale !== 'early') {
    expect(admitted.status).toBe(409);
    expect(
      await first(f.db, 'SELECT state FROM profile_reset_targets WHERE invitation_id=?', [
        preview.invitationId,
      ]),
    ).toEqual({ state: 'open' });
    expect(
      await first(f.db, 'SELECT state FROM profile_reset_invitations WHERE id=?', [
        preview.invitationId,
      ]),
    ).toEqual({ state: 'approved' });
    expect(
      await first(
        f.db,
        'SELECT state FROM scan_presentations WHERE operation_key=? AND scanner_id=?',
        [targetKey, f.scanner.id],
      ),
    ).toEqual({ state: 'reserved' });
    expect(
      await first(
        f.db,
        'SELECT consumed_at AS consumedAt FROM profile_reset_views WHERE invitation_id=?',
        [preview.invitationId],
      ),
    ).toEqual({ consumedAt: null });
    return;
  }
  expect(admitted.status, await admitted.clone().text()).toBe(200);
  expect(
    await first(f.db, 'SELECT state FROM profile_reset_targets WHERE invitation_id=?', [
      preview.invitationId,
    ]),
  ).toEqual({ state: 'used' });
  expect(
    await first(f.db, 'SELECT state FROM profile_reset_invitations WHERE id=?', [
      preview.invitationId,
    ]),
  ).toEqual({ state: 'used' });
  expect((await checkOf())?.suppressed ?? 0).toBe(anonymous ? 0 : 1);
  expect(
    await first(f.db, 'SELECT COUNT(*) AS n FROM profile_grant_fields WHERE pass_id=?', [
      f.pass.id,
    ]),
  ).toEqual({ n: 0 });
  expect(manager.id).not.toBe(signed.staff_id);
}
