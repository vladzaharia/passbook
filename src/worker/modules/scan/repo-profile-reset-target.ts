import type { Grant } from '../../platform/authority.ts';
import { grantedBatch } from '../../platform/authority-batch.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { exists, type GrantCond, tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type KioskResetOrigin, kioskResetOriginCheck } from '../people/repo-kiosk-reset-origin.ts';
import type { StopScope } from '../people/repo-profile-stop.ts';
import type { ScanActor } from './actor.ts';
import { type PresentationProof, presentationChecks } from './presentation-proof.ts';
import { currentReview, type Review } from './repo-profile-checks.ts';
import { type ResetReview, resetCheck } from './repo-profile-reset.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export interface ResetTarget {
  id: string;
  passId: string;
  invitationId: string;
  presentationId: string;
  scannerId: string;
  sessionId: string;
  staffId: string;
  staffAuthEpoch: number;
  permissionRevision: number;
  actorDigest: string;
  actionId: string;
  sourceActionId: string;
  operationKey: string;
  expiresAt: number;
  state: 'open' | 'used' | 'cancelled';
}
const projection = `SELECT t.id,t.pass_id AS passId,t.invitation_id AS invitationId,t.presentation_id AS presentationId,
  t.scanner_id AS scannerId,t.session_id AS sessionId,t.staff_id AS staffId,t.staff_auth_epoch AS staffAuthEpoch,t.permission_revision AS permissionRevision,
  t.actor_digest AS actorDigest,t.action_id AS actionId,t.source_action_id AS sourceActionId,t.operation_key AS operationKey,t.expires_at AS expiresAt,t.state
  FROM profile_reset_targets t`;
export function resetTargetOf(db: D1Database, actor: ScanActor, invitationId: string, now: number) {
  return first<ResetTarget>(
    db,
    `${projection} WHERE t.org_id=? AND t.mode=? AND t.invitation_id=? AND t.scanner_id=? AND t.session_id=? AND t.staff_id=? AND t.state='open' AND t.expires_at>?`,
    [
      actor.orgId,
      actor.mode,
      invitationId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      now,
    ],
  );
}
export function resetTargetByOperation(db: D1Database, actor: ScanActor, operationKey: string) {
  return first<ResetTarget>(
    db,
    `${projection} WHERE t.org_id=? AND t.mode=? AND t.scanner_id=? AND t.session_id=? AND t.operation_key=?`,
    [actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id, operationKey],
  );
}
export function resetCandidates(
  db: D1Database,
  actor: ScanActor,
  proof: PresentationProof,
  now: number,
) {
  return all<{ id: string }>(
    db,
    `SELECT i.id FROM profile_reset_invitations i
    JOIN profile_kiosk_reset_origins origin ON origin.org_id=i.org_id AND origin.mode=i.mode AND origin.pass_id=i.pass_id AND origin.invitation_id=i.id
    JOIN profile_reset_approvals approval ON approval.org_id=i.org_id AND approval.mode=i.mode AND approval.pass_id=i.pass_id AND approval.invitation_id=i.id
    JOIN scan_presentations candidate ON candidate.id=? AND candidate.org_id=i.org_id AND candidate.mode=i.mode AND candidate.pass_id=i.pass_id AND candidate.created_at>approval.created_at
    JOIN kiosk_profile_desk_cases marker ON marker.org_id=i.org_id AND marker.mode=i.mode AND marker.pass_id=i.pass_id AND marker.case_id=i.case_id
    JOIN scan_presentations initial ON initial.id=marker.presentation_id AND initial.org_id=i.org_id AND initial.mode=i.mode AND initial.pass_id=i.pass_id
    WHERE i.org_id=? AND i.mode=? AND i.pass_id=? AND i.session_id=? ${proof.actionId === 'auto' ? '' : 'AND i.action_id=?'} AND i.state='approved' AND i.expires_at>?
      AND candidate.event_id IS initial.event_id
      AND initial.binding_id=? AND initial.binding_revision=? AND initial.assignment_id=? AND initial.assignment_generation=?
      AND initial.credential_id=? AND initial.credential_generation=? AND initial.relationship_id=? AND initial.relationship_generation=?
      AND initial.subject_id=? AND initial.policy_epoch=? AND initial.state='used' LIMIT 2`,
    [
      proof.id,
      actor.orgId,
      actor.mode,
      proof.passId,
      proof.sessionId,
      ...(proof.actionId === 'auto' ? [] : [proof.actionId]),
      now,
      proof.bindingId,
      proof.bindingRevision,
      proof.assignmentId,
      proof.assignmentGeneration,
      proof.credentialId,
      proof.credentialGeneration,
      proof.relationshipId,
      proof.relationshipGeneration,
      proof.subjectId,
      proof.policyEpoch,
    ],
  );
}
export function resetTargetCheck(target: ResetTarget, now: number) {
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 FROM profile_reset_targets target JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=target.staff_id AND permission.may_open=1 AND permission.may_reset=1 AND permission.revision=target.permission_revision WHERE target.org_id={org} AND target.mode={mode}
    AND json_array(target.id,target.pass_id,target.invitation_id,target.presentation_id,target.scanner_id,target.session_id,target.staff_id,target.staff_auth_epoch,target.permission_revision,target.actor_digest,target.action_id,target.source_action_id,target.operation_key,target.state,target.expires_at>?)=?)`,
    [
      now,
      JSON.stringify([
        target.id,
        target.passId,
        target.invitationId,
        target.presentationId,
        target.scannerId,
        target.sessionId,
        target.staffId,
        target.staffAuthEpoch,
        target.permissionRevision,
        target.actorDigest,
        target.actionId,
        target.sourceActionId,
        target.operationKey,
        'open',
        1,
      ]),
    ],
  );
}
export function consumeResetTarget(g: Grant, target: ResetTarget, won: GrantCond[]) {
  g.update('profile_reset_targets', {
    where: { id: target.id, pass_id: target.passId, state: 'open' },
    set: { state: 'used' },
    when: won,
  });
  g.assert('lineage', [exists('profile_reset_targets', { id: target.id, state: 'used' })], {
    when: won,
  });
}
export async function insertResetTarget(
  ctx: ServiceContext,
  actor: ScanActor,
  target: ResetTarget,
  proof: PresentationProof,
  origin: KioskResetOrigin,
  row: Review,
  reset: ResetReview,
  fields: { output: string; version: string; assurance: string }[],
  stop?: StopScope,
) {
  const now = ctx.clock.now();
  const checks = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_reset_target',
    now,
    target: target.passId,
    checks: [
      kioskResetOriginCheck(origin, now),
      ...presentationChecks(actor, proof, now),
      currentReview(row),
      exactlyOne(
        'profile_desk_permissions',
        {
          staff_id: target.staffId,
          may_open: 1,
          may_reset: 1,
          revision: target.permissionRevision,
        },
        undefined,
        'staff',
      ),
    ],
  });
  const approval = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_reset_target',
    now,
    target: target.passId,
    checks: [resetCheck(row, reset, now, fields, stop)],
  });
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_reset_target',
    now,
    target: target.passId,
    tables: ['profile_reset_targets'],
  });
  g.insertSelect(
    'profile_reset_targets',
    [
      'id',
      'pass_id',
      'invitation_id',
      'presentation_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'staff_auth_epoch',
      'permission_revision',
      'actor_digest',
      'action_id',
      'source_action_id',
      'operation_key',
      'created_at',
      'expires_at',
      'state',
    ],
    [
      target.id,
      target.passId,
      target.invitationId,
      target.presentationId,
      target.scannerId,
      target.sessionId,
      target.staffId,
      target.staffAuthEpoch,
      target.permissionRevision,
      target.actorDigest,
      target.actionId,
      target.sourceActionId,
      target.operationKey,
      now,
      target.expiresAt,
      'open',
    ],
  );
  await grantedBatch(ctx.env.DB, [checks, approval, g]);
}
