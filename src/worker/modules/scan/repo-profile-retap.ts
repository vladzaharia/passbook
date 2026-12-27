import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';

// The customer tap uses the review operation key, distinct from the original act. Both
// reservations are immutable. The latest counter and the current binding must still agree.
export function matchingRetap(overrideId: string, now: number, freshId?: string) {
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 FROM profile_override_approvals v
    JOIN scan_overrides o ON o.org_id={org} AND o.mode={mode} AND o.id=v.override_id
    JOIN profile_review_attempts attempt ON attempt.org_id={org} AND attempt.mode={mode} AND attempt.id=v.attempt_id AND attempt.pass_id=v.pass_id
    JOIN scan_presentations original ON original.org_id={org} AND original.mode={mode}
      AND original.id=v.source_id AND original.operation_key=attempt.operation_key AND original.actor_digest=v.actor_digest
    JOIN scan_presentations fresh ON fresh.org_id={org} AND fresh.mode={mode}
      AND fresh.scanner_id=v.scanner_id AND fresh.session_id=v.session_id AND fresh.actor_digest=v.actor_digest
      AND fresh.operation_key=v.operation_key AND fresh.action_id=v.action_id AND fresh.created_at>o.granted_at
      AND fresh.pass_id=v.pass_id AND fresh.relationship_id=v.relationship_id AND fresh.relationship_generation=v.relationship_generation
      AND (fresh.binding_id, fresh.binding_revision, fresh.assignment_id, fresh.assignment_generation, fresh.credential_id, fresh.credential_generation, fresh.owner_generation, fresh.lifecycle_generation, fresh.tag_id, fresh.subject_id, fresh.keyset_id, fresh.key_version)
        = (original.binding_id, original.binding_revision, original.assignment_id, original.assignment_generation, original.credential_id, original.credential_generation, original.owner_generation, original.lifecycle_generation, original.tag_id, original.subject_id, original.keyset_id, original.key_version)
      AND fresh.counter>original.counter AND fresh.event_id IS original.event_id
    JOIN scan_presentation_bindings b ON b.org_id={org} AND b.mode={mode} AND b.pass_id=fresh.pass_id
      AND (b.binding_id, b.binding_revision, b.tag_id, b.credential_id, b.credential_generation, b.owner_generation, b.lifecycle_generation, b.assignment_id, b.assignment_generation, b.relationship_id, b.relationship_generation, b.subject_id, b.policy_epoch)
        = (fresh.binding_id, fresh.binding_revision, fresh.tag_id, fresh.credential_id, fresh.credential_generation, fresh.owner_generation, fresh.lifecycle_generation, fresh.assignment_id, fresh.assignment_generation, fresh.relationship_id, fresh.relationship_generation, fresh.subject_id, fresh.policy_epoch)
    JOIN nfc_tag_sun n ON n.tag_id=fresh.tag_id AND n.ctr=fresh.counter AND n.keyset_id=fresh.keyset_id AND n.key_version=fresh.key_version
    JOIN nfc_tag_keysets ks ON ks.id=n.keyset_id AND ks.disabled_at IS NULL
    JOIN nfc_tag_keys kv ON kv.keyset_id=n.keyset_id AND kv.version=n.key_version AND kv.state<>'retired'
    WHERE v.org_id={org} AND v.mode={mode} AND v.override_id=? AND v.source_kind='local'
      AND original.state='reserved' AND fresh.state='reserved' AND attempt.source_id=original.id AND attempt.source_kind='local'
      AND v.policy_epoch=fresh.policy_epoch AND v.owner_generation=fresh.owner_generation
      AND v.credential_generation=fresh.credential_generation AND v.lifecycle_generation=fresh.lifecycle_generation
      AND b.starts_at<=? AND (b.ends_at IS NULL OR b.ends_at>?)
      AND MIN(original.expires_at,fresh.expires_at,attempt.expires_at,v.expires_at)>?
      ${freshId ? "AND fresh.id=? AND v.state='used' AND o.state='used'" : ''})`,
    [overrideId, now, now, now, ...(freshId ? [freshId] : [])],
  );
}

export function managerSource(db: D1Database, actor: ScanActor, caseId: string, passId: string) {
  return first<{
    overrideId: string;
    sourceKind: 'code' | 'local' | 'shared' | null;
    sourceId: string | null;
    key: string | null;
    rawAction: string | null;
    inputDigest: string | null;
    actorDigest: string | null;
    expiresAt: number | null;
  }>(
    db,
    `SELECT m.override_id AS overrideId,v.source_kind AS sourceKind,v.source_id AS sourceId,
    v.operation_key AS key,attempt.source_action_id AS rawAction,attempt.input_digest AS inputDigest,attempt.actor_digest AS actorDigest,
    MIN(v.expires_at,attempt.expires_at) AS expiresAt
    FROM profile_desk_manager_cases m
    LEFT JOIN profile_override_approvals v ON v.override_id=m.override_id AND v.case_id=m.case_id AND v.pass_id=m.pass_id
      AND v.org_id=m.org_id AND v.mode=m.mode AND v.scanner_id=? AND v.session_id=? AND v.requester_staff_id=? AND v.state='used'
    LEFT JOIN profile_review_attempts attempt ON attempt.id=v.attempt_id AND attempt.org_id=v.org_id AND attempt.mode=v.mode AND attempt.pass_id=v.pass_id
    WHERE m.org_id=? AND m.mode=? AND m.pass_id=? AND m.case_id=?`,
    [
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      actor.orgId,
      actor.mode,
      passId,
      caseId,
    ],
  );
}
