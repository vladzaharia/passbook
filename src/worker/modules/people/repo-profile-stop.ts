import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';

/** Snapshot of one anonymous decline; it never represents a person's standing preference. */
export interface StopScope {
  caseId: string | null;
  caseState: 'open' | 'resolved' | null;
  challengeId: string;
  attemptId: string;
  passId: string;
  requestId: string;
  requestRevision: number;
  relationshipId: string;
  relationshipGeneration: number;
  policyEpoch: number;
  ownerGeneration: number;
  credentialGeneration: number;
  lifecycleGeneration: number;
  scannerId: string;
  sessionId: string;
  actionId: string;
  operationKey: string;
  guestDigest: string;
  expiresAt: number;
}
const select = `SELECT h.challenge_id AS challengeId,attempt.id AS attemptId,attempt.pass_id AS passId,
  attempt.request_id AS requestId,q.revision AS requestRevision,attempt.relationship_id AS relationshipId,
  attempt.relationship_generation AS relationshipGeneration,attempt.policy_epoch AS policyEpoch,
  attempt.owner_generation AS ownerGeneration,attempt.credential_generation AS credentialGeneration,
  attempt.lifecycle_generation AS lifecycleGeneration,attempt.scanner_id AS scannerId,attempt.session_id AS sessionId,
  attempt.action_id AS actionId,attempt.operation_key AS operationKey,attempt.actor_digest AS guestDigest,
  attempt.expires_at AS expiresAt`;
const joins = `FROM kiosk_profile_desk_handoffs h
  JOIN profile_review_attempts attempt ON attempt.org_id=h.org_id AND attempt.mode=h.mode AND attempt.pass_id=h.pass_id AND attempt.id=h.attempt_id
  JOIN profile_customer_stops stop ON stop.org_id=attempt.org_id AND stop.mode=attempt.mode AND stop.pass_id=attempt.pass_id AND stop.id=attempt.id AND stop.request_id=attempt.request_id
  JOIN profile_requests q ON q.org_id=attempt.org_id AND q.mode=attempt.mode AND q.pass_id=attempt.pass_id AND q.id=attempt.request_id`;
const eligible = `attempt.state='closed' AND stop.operation='decline' AND attempt.source_kind='code'
  AND ((q.state IN ('pending','upcoming') AND q.revision=stop.request_revision+1)
    OR (q.state NOT IN ('pending','upcoming') AND q.revision=stop.request_revision))`;

export function stopHandoffOf(
  db: D1Database,
  orgId: string,
  mode: string,
  challengeId: string,
  now: number,
) {
  return first<StopScope>(
    db,
    `${select},NULL AS caseId,NULL AS caseState ${joins}
    WHERE h.org_id=? AND h.mode=? AND h.challenge_id=? AND ${eligible} AND attempt.expires_at>?`,
    [orgId, mode, challengeId, now],
  );
}
function stopCaseInState(
  db: D1Database,
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  caseId: string,
  now: number,
  state: 'open' | 'resolved',
) {
  return first<StopScope>(
    db,
    `${select},desk.id AS caseId,desk.state AS caseState ${joins}
    JOIN kiosk_profile_desk_cases marker ON marker.org_id=h.org_id AND marker.mode=h.mode AND marker.pass_id=h.pass_id AND marker.challenge_id=h.challenge_id
    JOIN profile_desk_cases desk ON desk.org_id=marker.org_id AND desk.mode=marker.mode AND desk.pass_id=marker.pass_id AND desk.id=marker.case_id
    WHERE h.org_id=? AND h.mode=? AND desk.id=? AND desk.state=? AND desk.expires_at>?
      AND ${eligible} AND attempt.expires_at>?`,
    [actor.orgId, actor.mode, caseId, state, now, now],
  );
}
export const stopCaseOf = (db: D1Database, actor: ScanActor, caseId: string, now: number) =>
  stopCaseInState(db, actor, caseId, now, 'resolved');
export const stopCaseForTenant = (
  db: D1Database,
  orgId: string,
  mode: ScanActor['mode'],
  caseId: string,
  now: number,
) => stopCaseInState(db, { orgId, mode }, caseId, now, 'resolved');
export const stopOpenCaseOf = (db: D1Database, actor: ScanActor, caseId: string, now: number) =>
  stopCaseInState(db, actor, caseId, now, 'open');

/** Recheck the stop alongside currentReview and the existing account, manager and K1 checks. */
export function stopScopeCheck(scope: StopScope, now: number) {
  return tenantCheck(
    'stale',
    `EXISTS(SELECT 1 FROM kiosk_profile_desk_handoffs h
    JOIN profile_review_attempts attempt ON attempt.org_id={org} AND attempt.mode={mode} AND attempt.pass_id=h.pass_id AND attempt.id=h.attempt_id
    JOIN profile_customer_stops stop ON stop.org_id={org} AND stop.mode={mode} AND stop.pass_id=attempt.pass_id AND stop.id=attempt.id AND stop.request_id=attempt.request_id
    JOIN profile_requests q ON q.org_id={org} AND q.mode={mode} AND q.pass_id=attempt.pass_id AND q.id=attempt.request_id
    WHERE h.org_id={org} AND h.mode={mode} AND h.challenge_id=? AND ${eligible} AND attempt.expires_at>?
      AND json_array(attempt.id,attempt.pass_id,attempt.request_id,q.revision,attempt.relationship_id,attempt.relationship_generation,
        attempt.policy_epoch,attempt.owner_generation,attempt.credential_generation,attempt.lifecycle_generation,attempt.scanner_id,attempt.session_id,
        attempt.action_id,attempt.operation_key,attempt.actor_digest,attempt.expires_at)=?
      ${scope.caseId ? 'AND EXISTS(SELECT 1 FROM kiosk_profile_desk_cases marker JOIN profile_desk_cases desk ON desk.org_id={org} AND desk.mode={mode} AND desk.pass_id=marker.pass_id AND desk.id=marker.case_id WHERE marker.org_id={org} AND marker.mode={mode} AND marker.challenge_id=h.challenge_id AND marker.pass_id=h.pass_id AND desk.id=? AND desk.state=? AND desk.expires_at>?)' : ''})`,
    [
      scope.challengeId,
      now,
      JSON.stringify([
        scope.attemptId,
        scope.passId,
        scope.requestId,
        scope.requestRevision,
        scope.relationshipId,
        scope.relationshipGeneration,
        scope.policyEpoch,
        scope.ownerGeneration,
        scope.credentialGeneration,
        scope.lifecycleGeneration,
        scope.scannerId,
        scope.sessionId,
        scope.actionId,
        scope.operationKey,
        scope.guestDigest,
        scope.expiresAt,
      ]),
      ...(scope.caseId ? [scope.caseId, scope.caseState ?? '', now] : []),
    ],
  );
}
export const stopCaseCheck = stopScopeCheck;
