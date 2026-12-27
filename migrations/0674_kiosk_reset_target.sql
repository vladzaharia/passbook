-- A kiosk reset keeps the manager's exact badge authority after the kiosk signs out.
CREATE TABLE profile_kiosk_reset_origins (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  staff_auth_epoch INTEGER NOT NULL,
  badge_id TEXT NOT NULL,
  badge_pass_id TEXT NOT NULL,
  badge_credential_generation INTEGER NOT NULL,
  badge_lifecycle_generation INTEGER NOT NULL,
  permission_revision INTEGER NOT NULL,
  scanner_credential_epoch INTEGER NOT NULL,
  scanner_config_epoch INTEGER NOT NULL,
  session_config_epoch INTEGER NOT NULL,
  PRIMARY KEY (org_id,mode,invitation_id),
  UNIQUE (org_id,mode,pass_id,invitation_id),
  FOREIGN KEY (org_id,mode,pass_id,invitation_id) REFERENCES profile_reset_invitations(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,case_id) REFERENCES profile_desk_cases(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (badge_id) REFERENCES scan_staff_badges(id) ON DELETE CASCADE
);
CREATE TRIGGER profile_kiosk_reset_origin_scope BEFORE INSERT ON profile_kiosk_reset_origins
WHEN NOT EXISTS (SELECT 1 FROM profile_reset_invitations i JOIN kiosk_profile_desk_cases k
  ON k.org_id=i.org_id AND k.mode=i.mode AND k.pass_id=i.pass_id AND k.case_id=i.case_id
  JOIN profile_desk_cases c ON c.org_id=i.org_id AND c.mode=i.mode AND c.pass_id=i.pass_id AND c.id=i.case_id
  JOIN profile_desk_proofs p ON p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id AND p.id=c.proof_id
  JOIN profile_desk_challenges h ON h.org_id=p.org_id AND h.mode=p.mode AND h.id=p.challenge_id
  JOIN scanners kiosk ON kiosk.id=i.scanner_id AND kiosk.org_id=i.org_id AND kiosk.mode=i.mode AND kiosk.device_role='kiosk' AND kiosk.revoked_at IS NULL AND kiosk.paused_at IS NULL AND kiosk.credential_epoch=NEW.scanner_credential_epoch AND kiosk.config_epoch=NEW.scanner_config_epoch
  JOIN scanning_devices link ON link.scanner_id=kiosk.id AND link.session_id=i.session_id
  JOIN scanning_sessions site ON site.id=i.session_id AND site.org_id=i.org_id AND site.mode=i.mode AND site.status='active' AND site.config_epoch=NEW.session_config_epoch
  JOIN scan_staff_badges badge ON badge.id=NEW.badge_id AND badge.org_id=i.org_id AND badge.mode=i.mode AND badge.staff_id=i.staff_id AND badge.pass_id=NEW.badge_pass_id AND badge.ended_at IS NULL
  JOIN scan_staff staff ON staff.id=i.staff_id AND staff.org_id=i.org_id AND staff.auth_epoch=NEW.staff_auth_epoch AND staff.role='manager' AND staff.disabled_at IS NULL
  JOIN passes badge_pass ON badge_pass.id=badge.pass_id AND badge_pass.org_id=i.org_id AND badge_pass.mode=i.mode AND badge_pass.credential_generation=NEW.badge_credential_generation AND badge_pass.lifecycle_generation=NEW.badge_lifecycle_generation
  WHERE i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.pass_id=NEW.pass_id AND i.id=NEW.invitation_id AND i.case_id=NEW.case_id AND i.staff_id=NEW.staff_id
    AND i.state='open' AND h.permission_revision=NEW.permission_revision)
BEGIN SELECT RAISE(ABORT, 'invalid kiosk reset origin'); END;
CREATE TRIGGER profile_kiosk_reset_origin_immutable BEFORE UPDATE ON profile_kiosk_reset_origins
BEGIN SELECT RAISE(ABORT, 'immutable kiosk reset origin'); END;

-- One named staffed reader reserves the already-approved visit and its fresh K1 presentation.
CREATE TABLE profile_reset_targets (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  presentation_id TEXT NOT NULL REFERENCES scan_presentations(id) ON DELETE CASCADE,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT NOT NULL REFERENCES scan_staff(id),
  staff_auth_epoch INTEGER NOT NULL,
  permission_revision INTEGER NOT NULL,
  actor_digest TEXT NOT NULL,
  action_id TEXT NOT NULL,
  source_action_id TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  state TEXT NOT NULL CHECK(state IN ('open','used','cancelled')),
  UNIQUE (org_id,mode,invitation_id),
  UNIQUE (presentation_id),
  UNIQUE (org_id,mode,scanner_id,session_id,operation_key),
  FOREIGN KEY (org_id,mode,pass_id,invitation_id) REFERENCES profile_reset_invitations(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_reset_target_scope BEFORE INSERT ON profile_reset_targets
WHEN NEW.state<>'open' OR NOT EXISTS (
  SELECT 1 FROM profile_reset_invitations i
  JOIN profile_kiosk_reset_origins origin ON origin.org_id=i.org_id AND origin.mode=i.mode AND origin.pass_id=i.pass_id AND origin.invitation_id=i.id
  JOIN profile_reset_approvals approval ON approval.org_id=i.org_id AND approval.mode=i.mode AND approval.pass_id=i.pass_id AND approval.invitation_id=i.id
  JOIN kiosk_profile_desk_cases marker ON marker.org_id=i.org_id AND marker.mode=i.mode AND marker.pass_id=i.pass_id AND marker.case_id=i.case_id
  JOIN scan_presentations original ON original.id=marker.presentation_id AND original.org_id=i.org_id AND original.mode=i.mode AND original.pass_id=i.pass_id AND original.state='used'
  JOIN scan_presentations target ON target.id=NEW.presentation_id AND target.org_id=i.org_id AND target.mode=i.mode AND target.pass_id=i.pass_id
  JOIN scanning_devices device ON device.scanner_id=NEW.scanner_id AND device.session_id=NEW.session_id
  JOIN profile_desk_permissions permission ON permission.org_id=i.org_id AND permission.mode=i.mode AND permission.staff_id=NEW.staff_id AND permission.may_open=1 AND permission.may_reset=1 AND permission.revision=NEW.permission_revision
  JOIN scanners scanner ON scanner.id=NEW.scanner_id AND scanner.org_id=i.org_id AND scanner.mode=i.mode AND scanner.device_role='scan' AND scanner.staff_id=NEW.staff_id AND scanner.staff_auth_epoch=NEW.staff_auth_epoch AND scanner.revoked_at IS NULL
  WHERE i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.pass_id=NEW.pass_id AND i.id=NEW.invitation_id AND i.state='approved'
    AND i.session_id=NEW.session_id AND i.action_id=NEW.action_id AND i.expires_at>=NEW.expires_at
    AND target.state='reserved' AND target.expires_at>=NEW.expires_at AND target.scanner_id=NEW.scanner_id AND target.session_id=NEW.session_id
    AND target.action_id=NEW.source_action_id AND target.operation_key=NEW.operation_key AND (NEW.source_action_id=NEW.action_id OR NEW.source_action_id='auto') AND target.created_at>approval.created_at
    AND target.event_id IS original.event_id
    AND target.binding_id=original.binding_id AND target.binding_revision=original.binding_revision
    AND target.assignment_id=original.assignment_id AND target.assignment_generation=original.assignment_generation
    AND target.credential_id=original.credential_id AND target.credential_generation=original.credential_generation
    AND target.relationship_id=original.relationship_id AND target.relationship_generation=original.relationship_generation AND target.subject_id=original.subject_id
)
BEGIN SELECT RAISE(ABORT, 'invalid reset target'); END;
CREATE TRIGGER profile_reset_target_transition BEFORE UPDATE ON profile_reset_targets
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
 OR NEW.invitation_id IS NOT OLD.invitation_id OR NEW.presentation_id IS NOT OLD.presentation_id OR NEW.scanner_id IS NOT OLD.scanner_id
 OR NEW.session_id IS NOT OLD.session_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.staff_auth_epoch IS NOT OLD.staff_auth_epoch
 OR NEW.permission_revision IS NOT OLD.permission_revision OR NEW.actor_digest IS NOT OLD.actor_digest OR NEW.action_id IS NOT OLD.action_id OR NEW.source_action_id IS NOT OLD.source_action_id OR NEW.operation_key IS NOT OLD.operation_key
 OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at OR OLD.state<>'open' OR NEW.state NOT IN ('used','cancelled')
BEGIN SELECT RAISE(ABORT, 'invalid reset target transition'); END;

DROP TRIGGER profile_reset_view_scope;
CREATE TRIGGER profile_reset_view_scope BEFORE INSERT ON profile_reset_views
WHEN NEW.outcome IS NOT NULL OR NEW.outcome_key IS NOT NULL OR NEW.recorded_at IS NOT NULL OR NEW.consumed_at IS NOT NULL
OR NOT EXISTS (SELECT 1 FROM profile_reset_invitations i WHERE i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.pass_id=NEW.pass_id
 AND i.id=NEW.invitation_id AND i.request_id=NEW.request_id AND i.state='approved' AND i.expires_at>=NEW.expires_at
 AND ((i.scanner_id=NEW.scanner_id AND i.session_id=NEW.session_id AND i.staff_id=NEW.staff_id)
   OR EXISTS(SELECT 1 FROM profile_reset_targets t WHERE t.org_id=i.org_id AND t.mode=i.mode AND t.pass_id=i.pass_id AND t.invitation_id=i.id
     AND t.state='open' AND t.scanner_id=NEW.scanner_id AND t.session_id=NEW.session_id AND t.staff_id=NEW.staff_id AND t.staff_auth_epoch=NEW.staff_auth_epoch AND t.expires_at>=NEW.expires_at)))
BEGIN SELECT RAISE(ABORT, 'invalid reset view'); END;

-- Permit only the matched, consumed same-session staffed target.
DROP TRIGGER scan_profile_success;
CREATE TRIGGER scan_profile_success BEFORE UPDATE OF state,outcome,pass_id ON scans
WHEN NEW.state='done' AND NEW.outcome='ok' AND NOT (NEW.direction IS 'out' AND NEW.out_cause IS 'desk' AND NEW.action_kind IS NULL) AND EXISTS (
  SELECT 1 FROM passes p WHERE p.id=NEW.pass_id AND p.profile_required=1)
AND NOT EXISTS (
  SELECT 1 FROM profile_review_attempts a JOIN passes p ON p.id=a.pass_id
  JOIN profile_viewer_receipts v ON v.attempt_id=a.id AND v.outcome='matched'
  JOIN pass_profile_policy_epochs e ON e.pass_id=p.id AND e.epoch=a.policy_epoch
  WHERE a.org_id=NEW.org_id AND a.mode=NEW.mode AND a.pass_id=NEW.pass_id
    AND a.state='used' AND a.scanner_id=NEW.scanner_id AND a.session_id=NEW.session_id
    AND a.operation_key=NEW.idempotency_key AND a.action_id=NEW.action_id
    AND a.owner_generation=p.owner_generation AND a.credential_generation=p.credential_generation
    AND a.lifecycle_generation=p.lifecycle_generation AND NEW.action_kind='check_in'
    AND NEW.offline=0 AND NEW.override_of IS NULL AND NEW.via IS NULL)
AND NOT EXISTS (
  SELECT 1 FROM profile_check_exceptions x
  JOIN profile_desk_cases c ON c.org_id=x.org_id AND c.mode=x.mode AND c.pass_id=x.pass_id AND c.id=x.case_id AND c.state='resolved'
  JOIN profile_desk_proofs proof ON proof.org_id=x.org_id AND proof.mode=x.mode AND proof.pass_id=x.pass_id AND proof.id=c.proof_id
  JOIN passes p ON p.org_id=x.org_id AND p.mode=x.mode AND p.id=x.pass_id
  JOIN pass_profile_policy_epochs e ON e.org_id=x.org_id AND e.mode=x.mode AND e.pass_id=x.pass_id AND e.epoch=x.policy_epoch
  WHERE x.org_id=NEW.org_id AND x.mode=NEW.mode AND x.pass_id=NEW.pass_id
    AND x.scanner_id=NEW.scanner_id AND x.session_id=NEW.session_id AND x.staff_id=NEW.staff_id
    AND x.admission_operation_key=NEW.idempotency_key AND x.action_id=NEW.action_id
    AND x.used_at IS NOT NULL AND x.used_at>=x.created_at AND x.used_at<x.expires_at
    AND proof.owner_generation=p.owner_generation AND proof.credential_generation=p.credential_generation
    AND proof.lifecycle_generation=p.lifecycle_generation AND NEW.action_kind='check_in'
    AND NEW.offline=0 AND NEW.override_of IS NULL AND (
      (NEW.via IS NULL AND NOT EXISTS(SELECT 1 FROM kiosk_profile_desk_cases k WHERE k.case_id=c.id))
      OR (NEW.via='kiosk_scan' AND NEW.direction IS NOT 'out' AND NEW.method='nfc' AND EXISTS(
        SELECT 1 FROM kiosk_profile_desk_cases k
        JOIN kiosk_profile_desk_handoffs h ON h.org_id=k.org_id AND h.mode=k.mode AND h.pass_id=k.pass_id AND h.challenge_id=k.challenge_id
        JOIN profile_review_attempts guest ON guest.org_id=h.org_id AND guest.mode=h.mode AND guest.pass_id=h.pass_id AND guest.id=h.attempt_id
        WHERE k.org_id=c.org_id AND k.mode=c.mode AND k.pass_id=c.pass_id AND k.case_id=c.id
          AND guest.scanner_id=NEW.scanner_id AND guest.session_id=NEW.session_id
          AND guest.operation_key=NEW.idempotency_key AND guest.action_id=NEW.action_id
          AND guest.state IN ('waiting','closed')))))
AND NOT EXISTS (
  SELECT 1 FROM profile_reset_invitations i JOIN profile_reset_views v ON v.org_id=i.org_id AND v.mode=i.mode AND v.pass_id=i.pass_id AND v.request_id=i.request_id AND v.invitation_id=i.id
  JOIN profile_desk_cases c ON c.org_id=i.org_id AND c.mode=i.mode AND c.pass_id=i.pass_id AND c.id=i.case_id AND c.state='resolved'
  JOIN profile_desk_proofs proof ON proof.org_id=i.org_id AND proof.mode=i.mode AND proof.pass_id=i.pass_id AND proof.id=c.proof_id
  JOIN passes p ON p.org_id=i.org_id AND p.mode=i.mode AND p.id=i.pass_id
  JOIN pass_profile_policy_epochs e ON e.org_id=i.org_id AND e.mode=i.mode AND e.pass_id=i.pass_id AND e.epoch=i.policy_epoch
  WHERE i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.pass_id=NEW.pass_id AND i.state='used'
    AND i.scanner_id=NEW.scanner_id AND i.session_id=NEW.session_id AND i.staff_id=NEW.staff_id
    AND i.admission_operation_key=NEW.idempotency_key AND i.action_id=NEW.action_id
    AND v.outcome='matched' AND v.consumed_at IS NOT NULL AND v.consumed_at<v.expires_at
    AND proof.owner_generation=p.owner_generation AND proof.credential_generation=p.credential_generation
    AND proof.lifecycle_generation=p.lifecycle_generation AND NEW.action_kind='check_in'
    AND NEW.offline=0 AND NEW.override_of IS NULL AND NEW.via IS NULL)
AND NOT EXISTS (
  SELECT 1 FROM profile_card_views v JOIN profile_card_details d ON d.org_id=v.org_id AND d.mode=v.mode
    AND d.pass_id=v.pass_id AND d.id=v.record_id AND d.ended_at IS NULL AND d.expires_at>v.used_at
  JOIN profile_desk_cases c ON c.id=v.case_id AND c.org_id=v.org_id AND c.mode=v.mode AND c.state='resolved'
  JOIN passes p ON p.id=d.pass_id AND p.org_id=d.org_id AND p.mode=d.mode
  JOIN credential_bindings b ON b.id=d.binding_id AND b.org_id=d.org_id AND b.mode=d.mode
    AND b.state='active' AND b.pass_id=d.pass_id AND b.assignment_id=d.assignment_id AND b.assignment_generation=d.assignment_generation
  JOIN carrier_assignments a ON a.id=b.assignment_id AND a.generation=b.assignment_generation AND a.closed_at IS NULL
  JOIN pass_profile_policy_epochs e ON e.pass_id=d.pass_id AND e.org_id=d.org_id AND e.mode=d.mode AND e.epoch=d.policy_epoch
  WHERE v.org_id=NEW.org_id AND v.mode=NEW.mode AND v.pass_id=NEW.pass_id AND v.outcome='matched'
    AND v.scanner_id=NEW.scanner_id AND v.session_id=NEW.session_id AND v.staff_id=NEW.staff_id
    AND v.operation_key=NEW.idempotency_key AND v.action_id=NEW.action_id
    AND v.used_at>=v.created_at AND v.used_at<v.expires_at AND d.owner_generation=p.owner_generation
    AND d.credential_generation=p.credential_generation AND d.lifecycle_generation=p.lifecycle_generation
    AND NEW.action_kind='check_in' AND NEW.offline=0 AND NEW.override_of IS NULL AND (
      (NEW.via IS NULL AND NOT EXISTS(SELECT 1 FROM kiosk_profile_desk_cases k WHERE k.case_id=c.id))
      OR (NEW.via='kiosk_scan' AND NEW.direction IS NOT 'out' AND NEW.method='nfc' AND EXISTS(
        SELECT 1 FROM kiosk_profile_desk_cases k
        JOIN kiosk_profile_desk_handoffs h ON h.org_id=k.org_id AND h.mode=k.mode AND h.pass_id=k.pass_id AND h.challenge_id=k.challenge_id
        JOIN profile_review_attempts guest ON guest.org_id=h.org_id AND guest.mode=h.mode AND guest.pass_id=h.pass_id AND guest.id=h.attempt_id
        JOIN kiosk_profile_card_views cv ON cv.org_id=k.org_id AND cv.mode=k.mode AND cv.pass_id=k.pass_id AND cv.view_id=v.id
        WHERE k.org_id=c.org_id AND k.mode=c.mode AND k.pass_id=c.pass_id AND k.case_id=c.id
          AND guest.scanner_id=NEW.scanner_id AND guest.session_id=NEW.session_id
          AND guest.operation_key=NEW.idempotency_key AND guest.action_id=NEW.action_id
          AND guest.state IN ('waiting','closed')))))
AND NOT EXISTS (
  SELECT 1 FROM profile_reset_invitations i
  JOIN profile_reset_targets target ON target.org_id=i.org_id AND target.mode=i.mode AND target.pass_id=i.pass_id AND target.invitation_id=i.id AND target.state='used'
  JOIN profile_reset_views view ON view.org_id=i.org_id AND view.mode=i.mode AND view.pass_id=i.pass_id AND view.request_id=i.request_id AND view.invitation_id=i.id
  JOIN profile_kiosk_reset_origins origin ON origin.org_id=i.org_id AND origin.mode=i.mode AND origin.pass_id=i.pass_id AND origin.invitation_id=i.id
  JOIN kiosk_profile_desk_cases marker ON marker.org_id=i.org_id AND marker.mode=i.mode AND marker.pass_id=i.pass_id AND marker.case_id=i.case_id
  JOIN profile_desk_cases desk ON desk.org_id=i.org_id AND desk.mode=i.mode AND desk.pass_id=i.pass_id AND desk.id=i.case_id AND desk.state='resolved'
  JOIN profile_desk_proofs proof ON proof.org_id=desk.org_id AND proof.mode=desk.mode AND proof.pass_id=desk.pass_id AND proof.id=desk.proof_id
  JOIN scan_presentations tap ON tap.id=target.presentation_id AND tap.org_id=target.org_id AND tap.mode=target.mode AND tap.pass_id=target.pass_id AND tap.state='used'
  JOIN passes pass ON pass.org_id=i.org_id AND pass.mode=i.mode AND pass.id=i.pass_id
  JOIN pass_profile_policy_epochs epoch ON epoch.org_id=i.org_id AND epoch.mode=i.mode AND epoch.pass_id=i.pass_id AND epoch.epoch=i.policy_epoch
  WHERE i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.pass_id=NEW.pass_id AND i.state='used'
    AND target.scanner_id=NEW.scanner_id AND target.session_id=NEW.session_id AND target.staff_id=NEW.staff_id
    AND target.session_id=i.session_id AND target.operation_key=NEW.idempotency_key AND target.action_id=NEW.action_id
    AND view.scanner_id=target.scanner_id AND view.session_id=target.session_id AND view.staff_id=target.staff_id
    AND view.outcome='matched' AND view.consumed_at IS NOT NULL AND view.consumed_at<view.expires_at AND view.consumed_at<target.expires_at
    AND tap.consumed_at=view.consumed_at AND tap.scanner_id=target.scanner_id AND tap.session_id=target.session_id AND tap.operation_key=target.operation_key AND tap.action_id=target.source_action_id
    AND proof.owner_generation=pass.owner_generation AND proof.credential_generation=pass.credential_generation AND proof.lifecycle_generation=pass.lifecycle_generation
    AND NEW.action_kind='check_in' AND NEW.offline=0 AND NEW.override_of IS NULL AND NEW.via IS NULL)
BEGIN SELECT RAISE(ABORT, 'protected scan requires a matching admission'); END;
