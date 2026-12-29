import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import { currentCard } from '../people/repo-exceptions.ts';
import type { ScanActor } from '../scan/actor.ts';
import type { KioskDeskOpen } from './profile-desk-types.ts';

export function attendedCase(
  db: D1Database,
  actor: ScanActor,
  caseId: string,
  state: 'open' | 'resolved',
  now: number,
) {
  return first<{
    attemptId: string;
    reservationId: string | null;
    basicBindingId: string | null;
    operationKey: string;
    passId: string;
  }>(
    db,
    `SELECT h.attempt_id AS attemptId,k.presentation_id AS reservationId,k.basic_binding_id AS basicBindingId,c.operation_key AS operationKey,c.pass_id AS passId
     FROM kiosk_profile_desk_cases k JOIN kiosk_profile_desk_handoffs h ON h.org_id=k.org_id AND h.mode=k.mode AND h.pass_id=k.pass_id AND h.challenge_id=k.challenge_id
     JOIN profile_desk_cases c ON c.org_id=k.org_id AND c.mode=k.mode AND c.pass_id=k.pass_id AND c.id=k.case_id
     WHERE k.org_id=? AND k.mode=? AND k.case_id=? AND c.scanner_id=? AND c.session_id=? AND c.staff_id=? AND c.state=? AND c.expires_at>?`,
    [
      actor.orgId,
      actor.mode,
      caseId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      state,
      now,
    ],
  );
}
export function hasKioskCase(db: D1Database, actor: ScanActor, caseId: string) {
  return first(
    db,
    'SELECT case_id FROM kiosk_profile_desk_cases WHERE org_id=? AND mode=? AND case_id=?',
    [actor.orgId, actor.mode, caseId],
  );
}
export function kioskCardReceipt(db: D1Database, actor: ScanActor, receiptId: string) {
  return first<{ caseId: string }>(
    db,
    'SELECT case_id AS caseId FROM profile_card_views WHERE org_id=? AND mode=? AND id=? AND scanner_id=? AND session_id=? AND staff_id=?',
    [
      actor.orgId,
      actor.mode,
      receiptId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
    ],
  );
}

/** A Basic tap is meaningful only alongside this independently confirmed, active guest handoff. */
export function basicCaseChecks(
  kiosk: KioskDeskOpen,
  caseId: string,
  now: number,
  viewId?: string,
) {
  if (!kiosk.basic) throw new Error('Missing Basic assignment.');
  const { manager, attempt, review } = kiosk.handoff;
  return [
    ...manager.bindingChecks,
    currentCard(review, kiosk.basic),
    tenantCheck(
      'lineage',
      `EXISTS(SELECT 1 FROM kiosk_profile_desk_cases k
        JOIN kiosk_profile_desk_handoffs h ON h.org_id={org} AND h.mode={mode} AND h.pass_id=k.pass_id AND h.challenge_id=k.challenge_id
        JOIN profile_review_attempts attempt ON attempt.org_id={org} AND attempt.mode={mode} AND attempt.pass_id=k.pass_id AND attempt.id=h.attempt_id
        JOIN profile_desk_cases c ON c.org_id={org} AND c.mode={mode} AND c.pass_id=k.pass_id AND c.id=k.case_id
        JOIN profile_desk_proofs proof ON proof.org_id={org} AND proof.mode={mode} AND proof.pass_id=k.pass_id AND proof.id=c.proof_id AND proof.challenge_id=h.challenge_id
        ${viewId ? 'JOIN kiosk_profile_card_views v ON v.org_id={org} AND v.mode={mode} AND v.pass_id=k.pass_id AND v.basic_binding_id=k.basic_binding_id AND v.view_id=?' : ''}
        WHERE k.org_id={org} AND k.mode={mode} AND k.case_id=? AND k.pass_id=? AND k.basic_binding_id=?
          AND attempt.id=? AND attempt.state=? AND attempt.actor_digest=? AND attempt.request_id=c.request_id AND attempt.operation_key=c.admission_operation_key
          AND proof.consumed_at=c.created_at AND MIN(attempt.expires_at,c.expires_at,proof.expires_at)>?)`,
      [
        ...(viewId ? [viewId] : []),
        caseId,
        attempt.passId,
        kiosk.basic.bindingId,
        attempt.id,
        attempt.state,
        attempt.guestDigest,
        now,
      ],
    ),
  ];
}
