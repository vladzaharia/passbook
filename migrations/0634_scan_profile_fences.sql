-- An existing offline list cannot be recalled from a disconnected device. A new mandatory pin
-- may only supersede a list that has expired, or precede the first appearance of the pass.
CREATE TRIGGER scan_profile_lease BEFORE INSERT ON pass_profile_policies
WHEN NEW.required=1 AND EXISTS (
  SELECT 1 FROM passes p JOIN scan_offline_state r ON r.org_id=p.org_id
  JOIN scanners s ON s.id=r.scanner_id AND s.org_id=p.org_id AND s.mode=p.mode
  WHERE p.id=NEW.pass_id AND p.org_id=NEW.org_id AND p.mode=NEW.mode
    AND r.roster_at>0 AND r.roster_at>=p.created_at AND r.roster_at+86400000>NEW.created_at)
BEGIN SELECT RAISE(ABORT, 'offline list still active'); END;

-- No import or legacy finalizer may manufacture a protected success. A normal admission first
-- consumes the matched attempt in the same batch, then closes the pending ledger row.
CREATE TRIGGER scan_profile_direct_success BEFORE INSERT ON scans
WHEN NEW.state='done' AND NEW.outcome='ok' AND NOT (NEW.direction IS 'out' AND NEW.out_cause IS 'desk' AND NEW.action_kind IS NULL) AND EXISTS (
  SELECT 1 FROM passes p WHERE p.id=NEW.pass_id AND p.profile_required=1)
BEGIN SELECT RAISE(ABORT, 'protected scan needs a pending claim'); END;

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
BEGIN SELECT RAISE(ABORT, 'protected scan requires a matching admission'); END;
