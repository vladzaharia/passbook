import { expect } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { sunTap } from '../scan/sun-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { laterKioskCardView } from './profile-desk-view-test-fixtures.ts';
import { testKioskReset } from './profile-reset-test-fixtures.ts';

export async function runKioskDeskFixture(
  kind:
    | 'skip'
    | 'save'
    | 'view'
    | 'too_early'
    | 'card_stale'
    | 'anonymous'
    | 'reset'
    | 'anonymous_reset'
    | 'reset_stale_origin'
    | 'reset_stale_target'
    | 'reset_early'
    | 'reset_stale_kiosk'
    | 'reset_expired'
    | 'reset_views_off'
    | 'wrong_role'
    | 'paused'
    | 'expired',
) {
  const f = await protectedTap({
    deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: 2_000_000_000_000 },
    cardOnly: { maxDurationSeconds: 600, notAfter: 4_102_444_800_000 },
  });
  f.ctx.env.RL_REFRESH = fakeRateLimiter({ limit: 8 });
  const kiosk = await pairKiosk(f.kit, f.tpl, { direction: 'in' }, { mode: 'test' });
  await run(
    f.db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT ?,session_id,org_id,mode,'phone','phone','{}' FROM scanning_devices WHERE scanner_id=?`,
    [kiosk.id, f.scanner.id],
  );
  const post = (path: string, body: object) => f.kit.post(kiosk.headers, path, body);
  const preflight = await post('/profile-checks', { ...f.body, actionId: 'auto' });
  expect(preflight.status, await preflight.clone().text()).toBe(200);
  const guest = ProfilePreflightResultSchema.parse(await preflight.json());
  if (guest.step !== 'review') throw new Error('Expected review');
  if (kind === 'anonymous' || kind === 'anonymous_reset') {
    const decline = await post(`/profile-checks/${guest.request.attemptId}/customer`, {
      operation: 'decline',
      termsDigest: guest.request.termsDigest,
    });
    expect(decline.status, await decline.clone().text()).toBe(200);
  } else await f.decide('decline');
  const manager = await makeScanStaff(f.kit.fx, {
    orgId: f.pass.orgId,
    role: kind === 'wrong_role' ? 'desk' : 'manager',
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
  const facts = await first<{
    auth_epoch: number;
    credential_generation: number;
    lifecycle_generation: number;
  }>(
    f.db,
    'SELECT s.auth_epoch,p.credential_generation,p.lifecycle_generation FROM scan_staff s JOIN passes p ON p.id=? WHERE s.id=?',
    [badge.id, manager.id],
  );
  if (!facts) throw new Error('Missing manager facts');
  await run(
    f.db,
    `UPDATE scanners SET staff_id=?,staff_since=?,staff_seen_at=?,staff_confirmed_at=?,staff_auth_epoch=?,staff_via='badge',staff_pin_kind='personal',staff_factor='rolling',staff_level='high',staff_badge_id=?,staff_badge_credential_generation=?,staff_badge_lifecycle_generation=? WHERE id=?`,
    [
      manager.id,
      now,
      now,
      now,
      facts.auth_epoch,
      badgeId,
      facts.credential_generation,
      facts.lifecycle_generation,
      kiosk.id,
    ],
  );
  await run(
    f.db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,may_card,revision) VALUES (?,'test',?,1,1,1,1,1)",
    [f.pass.orgId, manager.id],
  );
  if (kind === 'paused')
    await run(f.db, 'UPDATE scanners SET paused_at=? WHERE id=?', [now, kiosk.id]);
  if (kind === 'expired') f.kit.clock.advance(60_001);
  const challenge = await post('/kiosk/staff/profile-desk/challenge', {
    attemptId: guest.request.attemptId,
    idempotencyKey: key(),
  });
  if (kind === 'wrong_role' || kind === 'paused' || kind === 'expired') {
    expect(challenge.status).not.toBe(200);
    return;
  }
  expect(challenge.status, await challenge.clone().text()).toBe(200);
  const handoff = (await challenge.json()) as { challengeId: string; locator: string };
  const openKey = key();
  // The server orders reservation creation; this does not attest the instant of the RF read.
  const reserve = async () => {
    const intent = await post('/kiosk/staff/profile-presentations/intent', {
      actionId: 'check_in',
      idempotencyKey: openKey,
    });
    expect(intent.status, await intent.clone().text()).toBe(200);
    const reservation = await post('/kiosk/staff/profile-presentations', {
      intent: await intent.json(),
      evidence: f.evidence,
    });
    expect(reservation.status, await reservation.clone().text()).toBe(200);
    return ((await reservation.json()) as { presentation: string }).presentation;
  };
  const earlier = kind === 'too_early' ? await reserve() : null;
  if (earlier) f.kit.clock.advance(1);
  const preview = await previewDeskHandoff(f.ctx, f.owner.principal, f.request.id, handoff.locator);
  await authorizeDeskHandoff(f.ctx, f.owner.principal, f.request.id, {
    locator: handoff.locator,
    challengeId: preview.challengeId,
    expectedRevision: preview.requestRevision,
    noticeDigest: preview.noticeDigest,
  });
  f.kit.clock.advance(1);
  const presentation = earlier ?? (await reserve());
  const open = await post('/kiosk/staff/profile-desk/open', {
    challengeId: handoff.challengeId,
    presentation,
    idempotencyKey: openKey,
  });
  if (kind === 'too_early') {
    expect(open.status).not.toBe(200);
    expect(
      await first(f.db, 'SELECT case_id FROM kiosk_profile_desk_cases WHERE challenge_id=?', [
        handoff.challengeId,
      ]),
    ).toBeNull();
    return;
  }
  expect(open.status, await open.clone().text()).toBe(200);
  const c = (await open.json()) as {
    caseId: string;
    presentationId: string;
    revision: number;
    choices: string[];
  };
  expect(c.choices).toContain('skip');
  if (kind === 'anonymous' || kind === 'anonymous_reset') expect(c.choices).not.toContain('card');
  else expect(c.choices).toContain('card');
  if (
    kind === 'reset' ||
    kind === 'anonymous_reset' ||
    kind === 'reset_stale_origin' ||
    kind === 'reset_stale_target' ||
    kind === 'reset_early' ||
    kind === 'reset_stale_kiosk' ||
    kind === 'reset_expired' ||
    kind === 'reset_views_off'
  ) {
    await testKioskReset(
      f,
      kiosk,
      manager,
      post,
      c,
      kind === 'anonymous_reset',
      kind === 'reset_stale_origin'
        ? 'origin'
        : kind === 'reset_stale_target'
          ? 'target'
          : kind === 'reset_early'
            ? 'early'
            : kind === 'reset_stale_kiosk'
              ? 'kiosk'
              : kind === 'reset_expired'
                ? 'expired'
                : kind === 'reset_views_off'
                  ? 'views'
                  : undefined,
    );
    return;
  }
  if (kind === 'save' || kind === 'view' || kind === 'card_stale') {
    const replay = await post('/kiosk/staff/profile-desk/card-only/preview', {
      caseId: c.caseId,
      presentationId: c.presentationId,
      expectedRevision: c.revision,
      idempotencyKey: key(),
      evidence: { kind: 'sun', presentation },
    });
    expect(replay.status).not.toBe(200);
    f.kit.clock.advance(1);
    const cardKey = key();
    const cardIntent = await post('/kiosk/staff/profile-presentations/intent', {
      actionId: 'check_in',
      idempotencyKey: cardKey,
    });
    expect(cardIntent.status, await cardIntent.clone().text()).toBe(200);
    const second = await post('/kiosk/staff/profile-presentations', {
      intent: await cardIntent.json(),
      evidence: { kind: 'sun', tag: await sunTap(f.keyset, f.uid, 3) },
    });
    expect(second.status, await second.clone().text()).toBe(200);
    const secondProof = (await second.json()) as { presentation: string };
    const input = {
      caseId: c.caseId,
      presentationId: c.presentationId,
      expectedRevision: c.revision,
      idempotencyKey: cardKey,
      evidence: { kind: 'sun', presentation: secondProof.presentation },
    };
    const preview = await post('/kiosk/staff/profile-desk/card-only/preview', input);
    expect(preview.status, await preview.clone().text()).toBe(200);
    const notice = (await preview.json()) as { presentation: string };
    if (kind === 'card_stale')
      await run(
        f.db,
        'UPDATE profile_desk_permissions SET may_card=0, revision=revision+1 WHERE org_id=? AND staff_id=?',
        [f.pass.orgId, manager.id],
      );
    const saved = await post('/kiosk/staff/profile-desk/card-only/save', {
      ...input,
      presentation: notice.presentation,
      volunteered: true,
      values: { full_name: 'Sample A' },
    });
    if (kind === 'card_stale') {
      expect(saved.status).not.toBe(200);
      expect(
        await first(f.db, 'SELECT id FROM profile_card_details WHERE pass_id=?', [f.pass.id]),
      ).toBeNull();
      return;
    }
    expect(saved.status, await saved.clone().text()).toBe(200);
    const savedResult = (await saved.json()) as { step: string; continuation: string };
    expect(savedResult.step).toBe('continue');
    if (kind === 'save')
      return {
        caseId: c.caseId,
        continuation: savedResult.continuation,
        operationKey: f.body.idempotencyKey,
        post,
        kiosk,
        passId: f.pass.id,
        db: f.db,
        kit: f.kit,
        ctx: f.ctx,
      };
    const later = await laterKioskCardView(f, kiosk, manager, badgeId, facts, post);
    return { ...later, post, kiosk, passId: f.pass.id, db: f.db, kit: f.kit, ctx: f.ctx };
  } else {
    const result = await post('/kiosk/staff/profile-desk/resolve', {
      caseId: c.caseId,
      presentationId: c.presentationId,
      expectedRevision: c.revision,
      idempotencyKey: key(),
      choice: { action: 'skip', reason: 'checked_in_person' },
    });
    expect(result.status, await result.clone().text()).toBe(200);
    const decision = (await result.json()) as { step: string; continuation: string };
    if (kind === 'anonymous') {
      const global = await first<{ n: number }>(
        f.db,
        'SELECT count(*) AS n FROM profile_checks WHERE suppressed=1 AND subject_id=(SELECT subject_id FROM profile_relationships WHERE pass_id=?)',
        [f.pass.id],
      );
      expect(global?.n).toBe(0);
      const grants = await first<{ n: number }>(
        f.db,
        'SELECT count(*) AS n FROM profile_grant_fields WHERE pass_id=?',
        [f.pass.id],
      );
      expect(grants?.n).toBe(0);
    }
    expect(decision.step).toBe('continue');
    return {
      caseId: c.caseId,
      continuation: decision.continuation,
      operationKey: f.body.idempotencyKey,
      post,
      kiosk,
      passId: f.pass.id,
      db: f.db,
      kit: f.kit,
      ctx: f.ctx,
    };
  }
}

export async function kioskDeskScenario(kind: 'skip' | 'save' | 'view' | 'anonymous') {
  const result = await runKioskDeskFixture(kind);
  if (!result) throw new Error('Expected a completed kiosk decision');
  return result;
}
