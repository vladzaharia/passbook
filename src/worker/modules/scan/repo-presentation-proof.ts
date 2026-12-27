import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';
import type { PresentationProof, Reservation } from './presentation-proof.ts';

const projection = `SELECT id,org_id AS orgId,mode,pass_id AS passId,binding_id AS bindingId,
  binding_revision AS bindingRevision,tag_id AS tagId,credential_id AS credentialId,
  credential_generation AS credentialGeneration,owner_generation AS ownerGeneration,
  lifecycle_generation AS lifecycleGeneration,assignment_id AS assignmentId,
  assignment_generation AS assignmentGeneration,relationship_id AS relationshipId,
  relationship_generation AS relationshipGeneration,subject_id AS subjectId,policy_epoch AS policyEpoch,
  scanner_id AS scannerId,session_id AS sessionId,event_id AS eventId,actor_key AS actorKey,
  actor_digest AS actorDigest,operation_key AS operationKey,action_id AS actionId,
  expires_at AS expiresAt,keyset_id AS keysetId,key_version AS keyVersion,counter,state,
  evidence_digest AS evidenceDigest,reference_digest AS referenceDigest
  FROM scan_presentations WHERE org_id=? AND mode=? AND scanner_id=? AND session_id=?
    AND event_id IS ? AND actor_key=? AND actor_digest=?`;

export function findReservation(
  db: D1Database,
  actor: ScanActor,
  device: { scannerId: string; sessionId: string },
  digest: string,
  operation: string,
  byReference: boolean,
) {
  return first<Reservation>(
    db,
    projection + (byReference ? ' AND reference_digest=?' : ' AND operation_key=?'),
    [
      actor.orgId,
      actor.mode,
      device.scannerId,
      device.sessionId,
      actor.event?.id ?? null,
      actor.actorKey,
      digest,
      operation,
    ],
  );
}

// Only the checked assignment, environment and beneficiary can spend this reservation.
const binding = `FROM scan_presentation_bindings b
  WHERE b.org_id=? AND b.mode=? AND b.starts_at<=? AND (b.ends_at IS NULL OR b.ends_at>?)`;

type Binding = Pick<
  PresentationProof,
  | 'passId'
  | 'bindingId'
  | 'bindingRevision'
  | 'tagId'
  | 'credentialId'
  | 'credentialGeneration'
  | 'ownerGeneration'
  | 'lifecycleGeneration'
  | 'assignmentId'
  | 'assignmentGeneration'
  | 'relationshipId'
  | 'relationshipGeneration'
  | 'subjectId'
  | 'policyEpoch'
>;

export function verifiedBinding(db: D1Database, actor: ScanActor, ref: string, now: number) {
  return first<Binding>(
    db,
    `SELECT b.pass_id AS passId,b.binding_id AS bindingId,b.binding_revision AS bindingRevision,
    b.tag_id AS tagId,b.credential_id AS credentialId,b.credential_generation AS credentialGeneration,
    b.owner_generation AS ownerGeneration,b.lifecycle_generation AS lifecycleGeneration,
    b.assignment_id AS assignmentId,b.assignment_generation AS assignmentGeneration,b.relationship_id AS relationshipId,
    b.relationship_generation AS relationshipGeneration,b.subject_id AS subjectId,b.policy_epoch AS policyEpoch
    ${binding} AND b.tag_ref=?`,
    [actor.orgId, actor.mode, now, now, ref],
  );
}

export function bindingCheck(proof: PresentationProof, now: number): Check {
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 ${binding.replace('b.org_id=? AND b.mode=?', 'b.org_id={org} AND b.mode={mode}')}
    AND b.pass_id=? AND b.binding_id=? AND b.binding_revision=? AND b.tag_id=? AND b.credential_id=? AND b.credential_generation=?
    AND b.owner_generation=? AND b.lifecycle_generation=? AND b.assignment_id=? AND b.assignment_generation=?
    AND b.relationship_id=? AND b.relationship_generation=? AND b.subject_id=? AND b.policy_epoch=?)`,
    [
      now,
      now,
      proof.passId,
      proof.bindingId,
      proof.bindingRevision,
      proof.tagId,
      proof.credentialId,
      proof.credentialGeneration,
      proof.ownerGeneration,
      proof.lifecycleGeneration,
      proof.assignmentId,
      proof.assignmentGeneration,
      proof.relationshipId,
      proof.relationshipGeneration,
      proof.subjectId,
      proof.policyEpoch,
    ],
  );
}

// 0638 makes every binding and generation column immutable. Compare the live assignment
// to that exact snapshot inside the grant, without rebinding all its fields on admission.
export function reservationChecks(proof: PresentationProof, now: number): Check[] {
  return [
    tenantCheck(
      'lineage',
      `EXISTS(SELECT 1 FROM scan_presentations s
    JOIN scan_presentation_bindings b ON b.org_id={org} AND b.mode={mode}
      AND b.pass_id=s.pass_id AND b.binding_id=s.binding_id AND b.binding_revision=s.binding_revision
      AND b.tag_id=s.tag_id AND b.credential_id=s.credential_id AND b.credential_generation=s.credential_generation
      AND b.owner_generation=s.owner_generation AND b.lifecycle_generation=s.lifecycle_generation
      AND b.assignment_id=s.assignment_id AND b.assignment_generation=s.assignment_generation
      AND b.relationship_id=s.relationship_id AND b.relationship_generation=s.relationship_generation
      AND b.subject_id=s.subject_id AND b.policy_epoch=s.policy_epoch
      AND b.starts_at<=? AND (b.ends_at IS NULL OR b.ends_at>?)
    JOIN nfc_tag_sun n ON n.tag_id=s.tag_id AND n.ctr=s.counter AND n.keyset_id=s.keyset_id AND n.key_version=s.key_version
    JOIN nfc_tag_keysets keyset ON keyset.id=n.keyset_id AND keyset.disabled_at IS NULL
    JOIN nfc_tag_keys keyversion ON keyversion.keyset_id=n.keyset_id AND keyversion.version=n.key_version AND keyversion.state<>'retired'
    WHERE s.org_id={org} AND s.mode={mode} AND s.id=? AND s.pass_id=? AND s.binding_id=?
    AND s.actor_digest=? AND s.operation_key=? AND s.action_id=? AND s.expires_at>? AND s.state='reserved')`,
      [
        now,
        now,
        proof.id,
        proof.passId,
        proof.bindingId,
        proof.actorDigest,
        proof.operationKey,
        proof.actionId,
        now,
      ],
    ),
  ];
}
