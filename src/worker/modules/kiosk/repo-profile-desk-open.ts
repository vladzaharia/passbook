import { tenantCheck } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { currentCard } from '../people/repo-exceptions.ts';
import { stopScopeCheck } from '../people/repo-profile-stop.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { KioskDeskOpen } from './profile-desk-types.ts';
import { kioskPresentationChecks } from './profile-presentations.ts';

export function kioskDeskOpenGuard(
  ctx: ServiceContext,
  actor: ScanActor,
  kiosk: KioskDeskOpen,
  challengeId: string,
  passId: string,
  now: number,
) {
  const { attempt } = kiosk.handoff;
  return scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_desk_open',
    now,
    target: passId,
    checks: [
      ...(kiosk.presentation
        ? kioskPresentationChecks(actor, kiosk.presentation, now)
        : [...kiosk.handoff.manager.bindingChecks, currentCard(kiosk.handoff.review, kiosk.basic)]),
      ...(kiosk.stop ? [stopScopeCheck(kiosk.stop, now)] : []),
      tenantCheck(
        'stale',
        `EXISTS(SELECT 1 FROM kiosk_profile_desk_handoffs h
        JOIN profile_review_attempts attempt ON attempt.id=h.attempt_id AND attempt.org_id={org} AND attempt.mode={mode} AND attempt.pass_id=h.pass_id
        JOIN profile_desk_proofs proof ON proof.org_id={org} AND proof.mode={mode} AND proof.pass_id=h.pass_id AND proof.challenge_id=h.challenge_id
        ${kiosk.presentation ? 'JOIN scan_presentations presented ON presented.org_id={org} AND presented.mode={mode} AND presented.pass_id=h.pass_id AND presented.id=? AND presented.created_at>proof.created_at' : ''}
        WHERE h.org_id={org} AND h.mode={mode} AND h.challenge_id=? AND h.pass_id=? AND attempt.id=?
          AND attempt.actor_digest=? AND attempt.state=? AND attempt.expires_at>?)`,
        [
          ...(kiosk.presentation ? [kiosk.presentation.id] : []),
          challengeId,
          passId,
          attempt.id,
          attempt.guestDigest,
          attempt.state,
          now,
        ],
      ),
    ],
  });
}
