import { expect } from 'vitest';
import type { makeScanStaff } from '../../../../test/helpers/index.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { run } from '../../platform/db.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import type { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { sunTap } from '../scan/sun-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import type { pairKiosk } from './lookup-test-fixtures.ts';

export async function laterKioskCardView(
  f: Awaited<ReturnType<typeof protectedTap>>,
  kiosk: Awaited<ReturnType<typeof pairKiosk>>,
  manager: Awaited<ReturnType<typeof makeScanStaff>>,
  badgeId: string,
  facts: { auth_epoch: number; credential_generation: number; lifecycle_generation: number },
  post: (path: string, body: object) => Promise<Response>,
  basic?: { uid: string },
) {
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
  const nextPresentation = basic
    ? null
    : await (async () => {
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
        return (await nextTap.json()) as { presentation: string };
      })();
  const nextOpen = await post('/kiosk/staff/profile-desk/open', {
    challengeId: nextHandoff.challengeId,
    ...(nextPresentation ? { presentation: nextPresentation.presentation } : { basic }),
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
  const viewPresentation = basic
    ? null
    : await (async () => {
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
        return (await viewTap.json()) as { presentation: string };
      })();
  const viewInput = {
    caseId: nextCase.caseId,
    presentationId: nextCase.presentationId,
    expectedRevision: nextCase.revision,
    idempotencyKey: viewKey,
    evidence: viewPresentation
      ? { kind: 'sun', presentation: viewPresentation.presentation }
      : { kind: 'basic', ...basic },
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
  const decision = (await outcome.json()) as { step: string; continuation: string };
  expect(decision.step).toBe('continue');
  return {
    caseId: nextCase.caseId,
    continuation: decision.continuation,
    operationKey: nextBody.idempotencyKey,
  };
}
