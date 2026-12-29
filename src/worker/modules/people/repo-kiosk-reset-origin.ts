import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';

export interface KioskResetOrigin {
  invitationId: string;
  passId: string;
  caseId: string;
  scannerId: string;
  sessionId: string;
  staffId: string;
  staffAuthEpoch: number;
  badgeId: string;
  badgePassId: string;
  badgeCredentialGeneration: number;
  badgeLifecycleGeneration: number;
  permissionRevision: number;
  scannerCredentialEpoch: number;
  scannerConfigEpoch: number;
  sessionConfigEpoch: number;
  originalPresentationId: string;
  expiresAt: number;
}
const fields = `origin.invitation_id AS invitationId,origin.pass_id AS passId,origin.case_id AS caseId,
  invite.scanner_id AS scannerId,invite.session_id AS sessionId,origin.staff_id AS staffId,origin.staff_auth_epoch AS staffAuthEpoch,
  origin.badge_id AS badgeId,origin.badge_pass_id AS badgePassId,origin.badge_credential_generation AS badgeCredentialGeneration,
  origin.badge_lifecycle_generation AS badgeLifecycleGeneration,origin.permission_revision AS permissionRevision,
  origin.scanner_credential_epoch AS scannerCredentialEpoch,origin.scanner_config_epoch AS scannerConfigEpoch,
  origin.session_config_epoch AS sessionConfigEpoch,marker.presentation_id AS originalPresentationId,invite.expires_at AS expiresAt`;
const joins = `FROM profile_kiosk_reset_origins origin
 JOIN profile_reset_invitations invite ON invite.org_id=origin.org_id AND invite.mode=origin.mode AND invite.pass_id=origin.pass_id AND invite.id=origin.invitation_id AND invite.case_id=origin.case_id AND invite.staff_id=origin.staff_id
 JOIN kiosk_profile_desk_cases marker ON marker.org_id=origin.org_id AND marker.mode=origin.mode AND marker.pass_id=origin.pass_id AND marker.case_id=origin.case_id
 JOIN scan_presentations initial ON initial.id=marker.presentation_id AND initial.org_id=origin.org_id AND initial.mode=origin.mode AND initial.pass_id=origin.pass_id AND initial.state='used'
 JOIN scan_presentation_bindings binding ON binding.org_id=initial.org_id AND binding.mode=initial.mode AND binding.pass_id=initial.pass_id
  AND binding.binding_id=initial.binding_id AND binding.binding_revision=initial.binding_revision AND binding.tag_id=initial.tag_id
  AND binding.credential_id=initial.credential_id AND binding.credential_generation=initial.credential_generation
  AND binding.owner_generation=initial.owner_generation AND binding.lifecycle_generation=initial.lifecycle_generation
  AND binding.assignment_id=initial.assignment_id AND binding.assignment_generation=initial.assignment_generation
  AND binding.relationship_id=initial.relationship_id AND binding.relationship_generation=initial.relationship_generation
  AND binding.subject_id=initial.subject_id AND binding.policy_epoch=initial.policy_epoch
 JOIN scanners kiosk ON kiosk.id=invite.scanner_id AND kiosk.org_id=origin.org_id AND kiosk.mode=origin.mode AND kiosk.device_role='kiosk'
  AND kiosk.revoked_at IS NULL AND kiosk.paused_at IS NULL AND kiosk.credential_epoch=origin.scanner_credential_epoch AND kiosk.config_epoch=origin.scanner_config_epoch
 JOIN scanning_devices device ON device.scanner_id=kiosk.id AND device.session_id=invite.session_id
 JOIN scanning_sessions site ON site.id=invite.session_id AND site.org_id=origin.org_id AND site.mode=origin.mode AND site.status='active' AND site.config_epoch=origin.session_config_epoch
 JOIN scan_staff staff ON staff.id=origin.staff_id AND staff.org_id=origin.org_id AND staff.role='manager' AND staff.disabled_at IS NULL AND staff.auth_epoch=origin.staff_auth_epoch
 JOIN profile_desk_permissions permission ON permission.org_id=origin.org_id AND permission.mode=origin.mode AND permission.staff_id=origin.staff_id
  AND permission.may_open=1 AND permission.may_reset=1 AND permission.revision=origin.permission_revision
 JOIN scan_staff_badges badge ON badge.id=origin.badge_id AND badge.org_id=origin.org_id AND badge.mode=origin.mode AND badge.staff_id=origin.staff_id AND badge.pass_id=origin.badge_pass_id AND badge.ended_at IS NULL
 JOIN passes badge_pass ON badge_pass.id=origin.badge_pass_id AND badge_pass.org_id=origin.org_id AND badge_pass.mode=origin.mode
  AND badge_pass.status='active' AND badge_pass.deleted_at IS NULL AND badge_pass.removed_at IS NULL
  AND badge_pass.credential_generation=origin.badge_credential_generation AND badge_pass.lifecycle_generation=origin.badge_lifecycle_generation`;
const live = `invite.expires_at>? AND initial.expires_at>? AND binding.starts_at<=? AND (binding.ends_at IS NULL OR binding.ends_at>?)
 AND (kiosk.expires_at IS NULL OR kiosk.expires_at>?)`;
export function kioskResetOriginOf(
  db: D1Database,
  orgId: string,
  mode: string,
  invitationId: string,
  now: number,
) {
  return first<KioskResetOrigin>(
    db,
    `SELECT ${fields} ${joins} WHERE origin.org_id=? AND origin.mode=? AND origin.invitation_id=? AND ${live}`,
    [orgId, mode, invitationId, now, now, now, now, now],
  );
}
export function kioskResetOriginCheck(origin: KioskResetOrigin, now: number) {
  const tenantJoins = joins
    .replaceAll('=origin.org_id', '={org}')
    .replaceAll('=origin.mode', '={mode}')
    .replaceAll('=initial.org_id', '={org}')
    .replaceAll('=initial.mode', '={mode}');
  return tenantCheck(
    'stale',
    `EXISTS(SELECT 1 ${tenantJoins} WHERE origin.org_id={org} AND origin.mode={mode} AND ${live}
    AND json_array(origin.invitation_id,origin.pass_id,origin.case_id,invite.scanner_id,invite.session_id,origin.staff_id,origin.staff_auth_epoch,
      origin.badge_id,origin.badge_pass_id,origin.badge_credential_generation,origin.badge_lifecycle_generation,origin.permission_revision,
      origin.scanner_credential_epoch,origin.scanner_config_epoch,origin.session_config_epoch,marker.presentation_id,invite.expires_at)=?)`,
    [
      now,
      now,
      now,
      now,
      now,
      JSON.stringify([
        origin.invitationId,
        origin.passId,
        origin.caseId,
        origin.scannerId,
        origin.sessionId,
        origin.staffId,
        origin.staffAuthEpoch,
        origin.badgeId,
        origin.badgePassId,
        origin.badgeCredentialGeneration,
        origin.badgeLifecycleGeneration,
        origin.permissionRevision,
        origin.scannerCredentialEpoch,
        origin.scannerConfigEpoch,
        origin.sessionConfigEpoch,
        origin.originalPresentationId,
        origin.expiresAt,
      ]),
    ],
  );
}
