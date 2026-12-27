import { expect, it } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { sunTap } from '../scan/sun-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

it.each(['skip', 'card', 'too_early', 'card_stale'] as const)(
  'binds a kiosk desk %s to the beneficiary handoff and fresh assigned presentation',
  async (kind) => {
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
    await f.decide('decline');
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
    const challenge = await post('/kiosk/staff/profile-desk/challenge', {
      attemptId: guest.request.attemptId,
      idempotencyKey: key(),
    });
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
    const preview = await previewDeskHandoff(
      f.ctx,
      f.owner.principal,
      f.request.id,
      handoff.locator,
    );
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
    expect(c.choices).toContain('card');
    if (kind === 'card' || kind === 'card_stale') {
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
      expect(await saved.json()).toMatchObject({ step: 'continue' });
      // A later guest visit views the saved card only after a new handoff and two new reservations.
      await run(
        f.db,
        'UPDATE scanners SET staff_id=NULL,staff_since=NULL,staff_seen_at=NULL WHERE id=?',
        [kiosk.id],
      );
      const nextBody = { ...f.body, idempotencyKey: key(), actionId: 'auto' };
      const nextStep = ProfilePreflightResultSchema.parse(
        await (await post('/profile-checks', nextBody)).json(),
      );
      if (nextStep.step !== 'desk' || !nextStep.attemptId)
        throw new Error('Expected a private referral');
      f.kit.clock.advance(1);
      const nextNow = f.ctx.clock.now();
      await run(
        f.db,
        `UPDATE scanners SET staff_id=?,staff_since=?,staff_seen_at=?,staff_confirmed_at=?,staff_auth_epoch=?,staff_via='badge',staff_pin_kind='personal',staff_factor='rolling',staff_level='high',staff_badge_id=?,staff_badge_credential_generation=?,staff_badge_lifecycle_generation=? WHERE id=?`,
        [
          manager.id,
          nextNow,
          nextNow,
          nextNow,
          facts.auth_epoch,
          badgeId,
          facts.credential_generation,
          facts.lifecycle_generation,
          kiosk.id,
        ],
      );
      const nextChallenge = await post('/kiosk/staff/profile-desk/challenge', {
        attemptId: nextStep.attemptId,
        idempotencyKey: key(),
      });
      expect(nextChallenge.status, await nextChallenge.clone().text()).toBe(200);
      const nextHandoff = (await nextChallenge.json()) as { challengeId: string; locator: string };
      const nextPreview = await previewDeskHandoff(
        f.ctx,
        f.owner.principal,
        f.request.id,
        nextHandoff.locator,
      );
      await authorizeDeskHandoff(f.ctx, f.owner.principal, f.request.id, {
        locator: nextHandoff.locator,
        challengeId: nextPreview.challengeId,
        expectedRevision: nextPreview.requestRevision,
        noticeDigest: nextPreview.noticeDigest,
      });
      f.kit.clock.advance(1);
      const nextOpenKey = key();
      const nextIntent = await post('/kiosk/staff/profile-presentations/intent', {
        actionId: 'check_in',
        idempotencyKey: nextOpenKey,
      });
      expect(nextIntent.status, await nextIntent.clone().text()).toBe(200);
      const nextTap = await post('/kiosk/staff/profile-presentations', {
        intent: await nextIntent.json(),
        evidence: { kind: 'sun', tag: await sunTap(f.keyset, f.uid, 4) },
      });
      expect(nextTap.status, await nextTap.clone().text()).toBe(200);
      const nextPresentation = (await nextTap.json()) as { presentation: string };
      const nextOpen = await post('/kiosk/staff/profile-desk/open', {
        challengeId: nextHandoff.challengeId,
        presentation: nextPresentation.presentation,
        idempotencyKey: nextOpenKey,
      });
      expect(nextOpen.status, await nextOpen.clone().text()).toBe(200);
      const nextCase = (await nextOpen.json()) as {
        caseId: string;
        presentationId: string;
        revision: number;
      };
      f.kit.clock.advance(1);
      const viewKey = key();
      const viewIntent = await post('/kiosk/staff/profile-presentations/intent', {
        actionId: 'check_in',
        idempotencyKey: viewKey,
      });
      expect(viewIntent.status, await viewIntent.clone().text()).toBe(200);
      const viewTap = await post('/kiosk/staff/profile-presentations', {
        intent: await viewIntent.json(),
        evidence: { kind: 'sun', tag: await sunTap(f.keyset, f.uid, 5) },
      });
      expect(viewTap.status, await viewTap.clone().text()).toBe(200);
      const viewPresentation = (await viewTap.json()) as { presentation: string };
      const viewInput = {
        caseId: nextCase.caseId,
        presentationId: nextCase.presentationId,
        expectedRevision: nextCase.revision,
        idempotencyKey: viewKey,
        evidence: { kind: 'sun', presentation: viewPresentation.presentation },
      };
      const viewPreview = await post('/kiosk/staff/profile-desk/card-only/preview', viewInput);
      expect(viewPreview.status, await viewPreview.clone().text()).toBe(200);
      const viewNotice = (await viewPreview.json()) as { presentation: string; existing: boolean };
      expect(viewNotice.existing).toBe(true);
      const viewed = await post('/kiosk/staff/profile-desk/card-only/view', {
        ...viewInput,
        presentation: viewNotice.presentation,
      });
      expect(viewed.status, await viewed.clone().text()).toBe(200);
      const display = (await viewed.json()) as { receiptId: string; values: { full_name: string } };
      expect(display.values.full_name).toBe('Sample A');
      const outcome = await post('/kiosk/staff/profile-desk/card-only/outcome', {
        receiptId: display.receiptId,
        idempotencyKey: key(),
        outcome: 'matched',
      });
      expect(outcome.status, await outcome.clone().text()).toBe(200);
      expect(await outcome.json()).toMatchObject({ step: 'continue' });
    } else {
      const result = await post('/kiosk/staff/profile-desk/resolve', {
        caseId: c.caseId,
        presentationId: c.presentationId,
        expectedRevision: c.revision,
        idempotencyKey: key(),
        choice: { action: 'skip', reason: 'checked_in_person' },
      });
      expect(result.status, await result.clone().text()).toBe(200);
      expect(await result.json()).toMatchObject({ step: 'continue' });
    }
    expect(
      (
        await first<{ state: string }>(
          f.db,
          'SELECT state FROM scan_presentations WHERE id=(SELECT presentation_id FROM kiosk_profile_desk_cases WHERE case_id=?)',
          [c.caseId],
        )
      )?.state,
    ).toBe('used');
  },
);
