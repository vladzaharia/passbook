import { expect } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { sunTap } from '../scan/sun-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { type KioskDeskScenario, startKioskDesk } from './profile-desk-start-test-fixtures.ts';
import { laterKioskCardView } from './profile-desk-view-test-fixtures.ts';
import { testKioskReset } from './profile-reset-test-fixtures.ts';

export async function runKioskDeskFixture(kind: KioskDeskScenario) {
  const { f, post, kiosk, basic, manager, badgeId, facts, now, guest } = await startKioskDesk(kind);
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
  if (basic) {
    const denied = await post('/kiosk/staff/profile-desk/open', {
      challengeId: handoff.challengeId,
      basic,
      idempotencyKey: openKey,
    });
    expect(denied.status).not.toBe(200);
  }
  const preview = await previewDeskHandoff(f.ctx, f.owner.principal, f.request.id, handoff.locator);
  await authorizeDeskHandoff(f.ctx, f.owner.principal, f.request.id, {
    locator: handoff.locator,
    challengeId: preview.challengeId,
    expectedRevision: preview.requestRevision,
    noticeDigest: preview.noticeDigest,
  });
  f.kit.clock.advance(1);
  const presentation = basic ? undefined : (earlier ?? (await reserve()));
  const open = await post('/kiosk/staff/profile-desk/open', {
    challengeId: handoff.challengeId,
    ...(basic ? { basic } : { presentation }),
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
  if (
    kind === 'save' ||
    kind === 'view' ||
    kind === 'card_stale' ||
    kind === 'basic_save' ||
    kind === 'basic_view' ||
    kind === 'basic_stale'
  ) {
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
    const secondProof = basic
      ? null
      : await (async () => {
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
          return (await second.json()) as { presentation: string };
        })();
    const input = {
      caseId: c.caseId,
      presentationId: c.presentationId,
      expectedRevision: c.revision,
      idempotencyKey: cardKey,
      evidence: secondProof
        ? { kind: 'sun', presentation: secondProof.presentation }
        : { kind: 'basic', ...basic },
    };
    const preview = await post('/kiosk/staff/profile-desk/card-only/preview', input);
    expect(preview.status, await preview.clone().text()).toBe(200);
    const notice = (await preview.json()) as { presentation: string };
    if (basic) {
      const wrong = await post('/kiosk/staff/profile-desk/card-only/preview', {
        ...input,
        evidence: { kind: 'basic', uid: f.uid },
      });
      expect(wrong.status).not.toBe(200);
    }
    if (kind === 'basic_stale')
      await run(
        f.db,
        "UPDATE credential_bindings SET state='ended' WHERE id=(SELECT basic_binding_id FROM kiosk_profile_desk_cases WHERE case_id=?)",
        [c.caseId],
      );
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
    if (kind === 'card_stale' || kind === 'basic_stale') {
      expect(saved.status).not.toBe(200);
      expect(
        await first(f.db, 'SELECT id FROM profile_card_details WHERE pass_id=?', [f.pass.id]),
      ).toBeNull();
      return;
    }
    expect(saved.status, await saved.clone().text()).toBe(200);
    const savedResult = (await saved.json()) as { step: string; continuation: string };
    expect(savedResult.step).toBe('continue');
    if (kind === 'save' || kind === 'basic_save')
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
    const later = await laterKioskCardView(f, kiosk, manager, badgeId, facts, post, basic);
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

export async function kioskDeskScenario(
  kind: 'skip' | 'save' | 'view' | 'anonymous' | 'basic_save' | 'basic_view' | 'basic_skip',
) {
  const result = await runKioskDeskFixture(kind);
  if (!result) throw new Error('Expected a completed kiosk decision');
  return result;
}
