import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';

// A temporary anonymous stop follows only this exact assignment and staffed device session.
export const staffStopSql = `EXISTS(SELECT 1 FROM profile_customer_stops stop
  JOIN profile_review_attempts original ON original.id=stop.id AND original.org_id={org} AND original.mode={mode} AND original.pass_id=stop.pass_id
  JOIN profile_requests q ON q.id=stop.request_id AND q.org_id={org} AND q.mode={mode} AND q.pass_id=stop.pass_id
  WHERE stop.org_id={org} AND stop.mode={mode} AND stop.operation='decline' AND stop.hold_until>?
    AND original.state='closed' AND original.source_kind IN ('code','local')
    AND json_array(original.pass_id,original.request_id,original.relationship_id,original.relationship_generation,
      original.policy_epoch,original.owner_generation,original.credential_generation,original.lifecycle_generation,
      original.scanner_id,original.session_id,original.actor_digest,original.action_id)
      =json_array(attempt.pass_id,attempt.request_id,attempt.relationship_id,attempt.relationship_generation,
      attempt.policy_epoch,attempt.owner_generation,attempt.credential_generation,attempt.lifecycle_generation,
      attempt.scanner_id,attempt.session_id,attempt.actor_digest,attempt.action_id)
    AND ((q.state IN ('pending','upcoming') AND q.revision=stop.request_revision+1)
      OR (q.state NOT IN ('pending','upcoming') AND q.revision=stop.request_revision)))`;

export function staffStopCheck(attemptId: string, now: number) {
  return tenantCheck(
    'stale',
    `EXISTS(SELECT 1 FROM profile_review_attempts attempt
    WHERE attempt.org_id={org} AND attempt.mode={mode} AND attempt.id=? AND attempt.expires_at>? AND ${staffStopSql})`,
    [attemptId, now, now],
  );
}
export function staffStopOf(db: D1Database, actor: ScanActor, attemptId: string, now: number) {
  return first(
    db,
    `SELECT 1 FROM profile_review_attempts attempt
    WHERE attempt.org_id=? AND attempt.mode=? AND attempt.id=? AND attempt.scanner_id=? AND attempt.session_id=?
      AND attempt.expires_at>? AND ${staffStopSql.replaceAll('{org}', 'attempt.org_id').replaceAll('{mode}', 'attempt.mode')}`,
    [actor.orgId, actor.mode, attemptId, actor.scanner?.id, actor.scanningSession?.id, now, now],
  );
}

export async function staffStopForReview(
  db: D1Database,
  actor: ScanActor,
  row: import('./repo-profile-checks.ts').Review,
  digest: string,
  actionId: string,
  now: number,
) {
  const scope = [
    row.passId,
    row.requestId,
    row.relationshipId,
    row.relationshipGeneration,
    row.policyEpoch,
    row.ownerGeneration,
    row.credentialGeneration,
    row.lifecycleGeneration,
    actor.scanner?.id,
    actor.scanningSession?.id,
    digest,
    actionId,
  ];
  return first(
    db,
    `SELECT 1 FROM (SELECT ? AS pass_id,? AS request_id,? AS relationship_id,
    CAST(? AS INTEGER) AS relationship_generation,CAST(? AS INTEGER) AS policy_epoch,CAST(? AS INTEGER) AS owner_generation,CAST(? AS INTEGER) AS credential_generation,
    CAST(? AS INTEGER) AS lifecycle_generation,? AS scanner_id,? AS session_id,? AS actor_digest,? AS action_id) attempt
    WHERE ${staffStopSql.replaceAll('{org}', '?').replaceAll('{mode}', '?')}`,
    [...scope, actor.orgId, actor.mode, actor.orgId, actor.mode, actor.orgId, actor.mode, now],
  );
}
