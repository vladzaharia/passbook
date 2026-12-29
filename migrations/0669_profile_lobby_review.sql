-- A customer's signed-in browser explicitly selects a staffed desk at this scanning session.
-- No guest device may read values. A fresh presentation on another, staffed device is mandatory.
CREATE INDEX profile_return_receipt ON profile_viewer_receipts(decision_id,attempt_id);
CREATE VIEW profile_completed_returns AS
SELECT v.decision_id FROM profile_viewer_receipts v
JOIN profile_review_attempts attempt ON attempt.id=v.attempt_id AND attempt.request_id=v.request_id
WHERE attempt.state='used';

CREATE VIEW profile_lobby_returns AS
SELECT d.id AS decision_id,a.id AS source_id,a.session_id,a.expires_at,d.created_at AS authorized_at
FROM profile_customer_returns h
JOIN profile_review_attempts a ON a.id=h.id AND a.request_id=h.request_id AND a.state='waiting'
JOIN profile_decisions d ON d.return_attempt=a.id AND d.request_id=h.request_id AND d.operation='accept'
JOIN scanners s ON s.id=a.scanner_id AND s.org_id=h.org_id AND s.mode='test'
  AND s.credential_epoch=h.scanner_epoch AND s.config_epoch=h.config_epoch
  AND s.device_role='kiosk' AND s.revoked_at IS NULL AND s.paused_at IS NULL AND s.staff_id IS NULL
  AND (s.expires_at IS NULL OR s.expires_at>=a.expires_at)
JOIN scanning_devices sd ON sd.scanner_id=s.id AND sd.session_id=a.session_id
JOIN scanning_sessions site ON site.id=sd.session_id AND site.config_epoch=h.session_epoch AND site.status='active'
JOIN passes p ON p.id=a.pass_id AND p.credential_generation=a.credential_generation
  AND p.owner_generation=a.owner_generation AND p.lifecycle_generation=a.lifecycle_generation
JOIN pass_profile_policy_epochs epoch ON epoch.pass_id=p.id AND epoch.epoch=a.policy_epoch
WHERE h.staff_id IS NULL AND h.mode='test';

CREATE TRIGGER profile_lobby_confirmation BEFORE INSERT ON profile_decisions
WHEN NEW.return_attempt IS NOT NULL AND EXISTS(
  SELECT 1 FROM profile_review_attempts a JOIN scanners s ON s.id=a.scanner_id
  WHERE a.id=NEW.return_attempt AND s.device_role='kiosk' AND (s.paused_at IS NOT NULL OR s.staff_id IS NOT NULL)
)
BEGIN SELECT RAISE(ABORT,'private return unavailable'); END;

DROP TRIGGER profile_return_view_guard;
CREATE TRIGGER profile_return_view_guard BEFORE INSERT ON profile_viewer_receipts
WHEN EXISTS (
 SELECT 1 FROM profile_decisions d JOIN profile_requests q ON q.id=d.request_id
 JOIN pass_profile_policies p ON p.id=q.pass_policy_id
 WHERE d.id=NEW.decision_id AND d.return_attempt IS NOT NULL AND d.return_attempt<>NEW.attempt_id
 AND (json_extract(p.terms_json,'$.use')='once' OR NOT EXISTS (
  SELECT 1 FROM profile_completed_returns completed WHERE completed.decision_id=d.id
 ))
 AND NOT EXISTS (
  SELECT 1 FROM profile_lobby_returns source
  JOIN profile_review_attempts dest ON dest.id=NEW.attempt_id AND dest.session_id=source.session_id
    AND dest.request_id=q.id AND dest.created_at>=source.authorized_at AND dest.state='waiting'
  JOIN scanners employee ON employee.id=dest.scanner_id AND employee.device_role='scan'
    AND employee.staff_id=NEW.staff_id AND employee.id=NEW.scanner_id
  WHERE source.decision_id=d.id AND source.session_id=NEW.session_id AND source.expires_at>NEW.viewed_at
    AND NOT EXISTS(SELECT 1 FROM profile_viewer_receipts earlier WHERE earlier.decision_id=d.id)
 ))
BEGIN SELECT RAISE(ABORT,'wrong presentation'); END;
