import { tenantCheck } from '../../platform/authority-cond.ts';
import type { KioskDeskOpen } from './profile-desk-types.ts';
import { basicCaseChecks } from './repo-profile-desk-cases.ts';

/** Recheck the original guest attempt and the latest consumed tap in the check-in batch.
 * Card details require a second tap. A skip uses the opening tap. */
export function kioskAdmissionChecks(
  desk: KioskDeskOpen & { caseId: string },
  now: number,
  viewId?: string,
) {
  if (desk.basic) return basicCaseChecks(desk, desk.caseId, now, viewId);
  const { attempt, manager } = desk.handoff;
  const latest = viewId
    ? 'JOIN kiosk_profile_card_views v ON v.org_id={org} AND v.mode={mode} AND v.pass_id=k.pass_id AND v.view_id=?'
    : '';
  return [
    ...manager.bindingChecks,
    tenantCheck(
      'lineage',
      `EXISTS(SELECT 1 FROM kiosk_profile_desk_cases k
    JOIN kiosk_profile_desk_handoffs h ON h.org_id={org} AND h.mode={mode} AND h.pass_id=k.pass_id AND h.challenge_id=k.challenge_id
    JOIN profile_review_attempts attempt ON attempt.org_id={org} AND attempt.mode={mode} AND attempt.pass_id=k.pass_id AND attempt.id=h.attempt_id
    JOIN profile_desk_cases c ON c.org_id={org} AND c.mode={mode} AND c.pass_id=k.pass_id AND c.id=k.case_id
      AND (c.scanner_id,c.session_id,c.request_id,c.action_id,c.admission_operation_key,c.relationship_id,c.relationship_generation)
        =(attempt.scanner_id,attempt.session_id,attempt.request_id,attempt.action_id,attempt.operation_key,attempt.relationship_id,attempt.relationship_generation)
    JOIN scan_presentations p ON p.org_id={org} AND p.mode={mode} AND p.pass_id=k.pass_id AND p.id=k.presentation_id AND p.state='used'
    ${latest}
    JOIN scan_presentations s ON s.org_id={org} AND s.mode={mode} AND s.pass_id=k.pass_id
      AND s.id=${viewId ? 'v.presentation_id' : 'p.id'} AND s.state='used'
      AND (s.scanner_id,s.session_id,s.action_id,s.tag_id,s.keyset_id,s.key_version,s.binding_id,s.binding_revision,s.assignment_id,s.assignment_generation)
        =(c.scanner_id,c.session_id,c.action_id,p.tag_id,p.keyset_id,p.key_version,p.binding_id,p.binding_revision,p.assignment_id,p.assignment_generation)
    JOIN scan_presentation_bindings b ON b.org_id={org} AND b.mode={mode} AND b.pass_id=k.pass_id
      AND (b.binding_id,b.binding_revision,b.tag_id,b.credential_id,b.credential_generation,b.assignment_id,b.assignment_generation,
        b.relationship_id,b.relationship_generation,b.subject_id,b.policy_epoch,b.owner_generation,b.lifecycle_generation)
      =(s.binding_id,s.binding_revision,s.tag_id,s.credential_id,s.credential_generation,s.assignment_id,s.assignment_generation,
        attempt.relationship_id,attempt.relationship_generation,s.subject_id,attempt.policy_epoch,attempt.owner_generation,attempt.lifecycle_generation)
    JOIN nfc_tag_sun n ON n.tag_id=s.tag_id AND n.ctr=s.counter AND n.keyset_id=s.keyset_id AND n.key_version=s.key_version
    JOIN nfc_tag_keysets ks ON ks.id=n.keyset_id AND ks.disabled_at IS NULL
    JOIN nfc_tag_keys kv ON kv.keyset_id=n.keyset_id AND kv.version=n.key_version AND kv.state<>'retired'
    WHERE k.org_id={org} AND k.mode={mode} AND c.state='resolved' AND k.case_id=? AND json_array(k.pass_id,p.id,attempt.id,attempt.state,attempt.actor_digest)=?
      AND b.starts_at<=? AND (b.ends_at IS NULL OR b.ends_at>?)
      AND MIN(attempt.expires_at,c.expires_at,p.expires_at,s.expires_at)>?${viewId ? ' AND s.counter>p.counter' : ''})`,
      [
        ...(viewId ? [viewId] : []),
        desk.caseId,
        JSON.stringify([
          attempt.passId,
          desk.presentation.id,
          attempt.id,
          attempt.state,
          attempt.guestDigest,
        ]),
        now,
        now,
        now,
      ],
    ),
  ];
}
