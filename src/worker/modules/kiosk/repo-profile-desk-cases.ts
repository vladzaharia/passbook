import { first } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';

export function attendedCase(
  db: D1Database,
  actor: ScanActor,
  caseId: string,
  state: 'open' | 'resolved',
  now: number,
) {
  return first<{
    attemptId: string;
    reservationId: string;
    operationKey: string;
    passId: string;
  }>(
    db,
    `SELECT h.attempt_id AS attemptId,k.presentation_id AS reservationId,c.operation_key AS operationKey,c.pass_id AS passId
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
