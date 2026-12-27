-- A simple arrival has no direction. An in/out gate must record an entry.
-- Allow one attended arrival only on the kiosk that opened the matched case.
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
BEGIN SELECT RAISE(ABORT, 'protected scan requires a matching admission'); END;
