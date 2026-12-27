-- A shared screen can request a private return or stop. Only a beneficiary decision grants access.
CREATE TABLE profile_customer_returns (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_revision INTEGER NOT NULL,
  locator_hash TEXT NOT NULL UNIQUE,
  scanner_epoch INTEGER NOT NULL,
  config_epoch INTEGER NOT NULL,
  session_epoch INTEGER NOT NULL,
  staff_id TEXT,
  staff_since INTEGER,
  staff_epoch INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(org_id,mode,pass_id,id) REFERENCES profile_review_attempts(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_customer_returns_immutable BEFORE UPDATE ON profile_customer_returns
BEGIN SELECT RAISE(ABORT,'immutable return'); END;

CREATE TABLE profile_customer_stops (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_revision INTEGER NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('decline','cancel')),
  created_at INTEGER NOT NULL,
  hold_until INTEGER NOT NULL,
  CHECK(hold_until=created_at+(CASE WHEN operation='decline' THEN 900000 ELSE 0 END)),
  FOREIGN KEY(org_id,mode,pass_id,id) REFERENCES profile_review_attempts(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE INDEX profile_customer_hold ON profile_customer_stops(org_id,mode,request_id,hold_until);
CREATE TRIGGER profile_customer_stops_immutable BEFORE UPDATE ON profile_customer_stops
BEGIN SELECT RAISE(ABORT,'immutable stop'); END;
CREATE TRIGGER profile_customer_stop_scope BEFORE INSERT ON profile_customer_stops
WHEN NOT EXISTS (
  SELECT 1 FROM profile_review_attempts a JOIN profile_requests q ON q.id=a.request_id
  WHERE a.id=NEW.id AND a.request_id=NEW.request_id AND a.pass_id=NEW.pass_id
    AND a.org_id=NEW.org_id AND a.mode=NEW.mode AND q.revision=NEW.request_revision
    AND a.state IN ('waiting','ready') AND a.expires_at>NEW.created_at
)
BEGIN SELECT RAISE(ABORT,'customer review closed'); END;
CREATE TRIGGER profile_customer_stop AFTER INSERT ON profile_customer_stops
BEGIN
  UPDATE profile_review_attempts SET state='closed'
  WHERE org_id=NEW.org_id AND mode=NEW.mode AND pass_id=NEW.pass_id AND request_id=NEW.request_id
    AND state IN ('waiting','ready') AND (id=NEW.id OR NEW.operation='decline');
  -- An anonymous decline invalidates open previews. It never records a person's decision.
  UPDATE profile_requests SET revision=revision+1
  WHERE org_id=NEW.org_id AND mode=NEW.mode AND pass_id=NEW.pass_id AND id=NEW.request_id
    AND revision=NEW.request_revision AND state IN ('upcoming','pending') AND NEW.operation='decline';
END;
CREATE TRIGGER profile_review_stop_fence BEFORE INSERT ON profile_review_attempts
WHEN EXISTS(SELECT 1 FROM profile_customer_stops s WHERE s.org_id=NEW.org_id AND s.mode=NEW.mode
   AND s.request_id=NEW.request_id AND s.hold_until>NEW.created_at)
BEGIN SELECT RAISE(ABORT,'attended review required'); END;

-- The signed-in browser never supplies an attempt ID, device identifier or user ID as authority.
ALTER TABLE profile_decisions ADD COLUMN return_attempt TEXT;
CREATE UNIQUE INDEX profile_decision_return ON profile_decisions(return_attempt) WHERE return_attempt IS NOT NULL;
CREATE TRIGGER profile_decision_return_guard BEFORE INSERT ON profile_decisions
WHEN NEW.return_attempt IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM profile_customer_returns h
 JOIN profile_review_attempts a ON a.id=h.id AND a.request_id=h.request_id
 JOIN scanners s ON s.id=a.scanner_id AND s.org_id=h.org_id AND s.mode=h.mode AND s.revoked_at IS NULL
   AND s.credential_epoch=h.scanner_epoch AND s.config_epoch=h.config_epoch
   AND (s.expires_at IS NULL OR s.expires_at>NEW.created_at)
   AND s.staff_id IS h.staff_id AND s.staff_since IS h.staff_since
 JOIN scanning_devices d ON d.scanner_id=s.id AND d.session_id=a.session_id
 JOIN scanning_sessions ss ON ss.id=d.session_id AND ss.config_epoch=h.session_epoch AND ss.status='active'
 JOIN passes p ON p.id=h.pass_id AND p.credential_generation=a.credential_generation
   AND p.owner_generation=a.owner_generation AND p.lifecycle_generation=a.lifecycle_generation
 JOIN pass_profile_policy_epochs ep ON ep.pass_id=p.id AND ep.epoch=a.policy_epoch
 WHERE h.id=NEW.return_attempt AND h.org_id=NEW.org_id AND h.mode=NEW.mode AND h.pass_id=NEW.pass_id
   AND h.request_id=NEW.request_id AND h.request_revision+1=NEW.request_revision
   AND a.state='waiting' AND a.expires_at>NEW.created_at AND NEW.operation IN ('accept','decline')
   AND (h.staff_id IS NULL OR EXISTS(SELECT 1 FROM scan_staff st WHERE st.id=h.staff_id AND st.auth_epoch=h.staff_epoch))
)
BEGIN SELECT RAISE(ABORT,'private return unavailable'); END;
CREATE TRIGGER profile_return_view_guard BEFORE INSERT ON profile_viewer_receipts
WHEN EXISTS (
 SELECT 1 FROM profile_decisions d JOIN profile_requests q ON q.id=d.request_id
 JOIN pass_profile_policies p ON p.id=q.pass_policy_id
 WHERE d.id=NEW.decision_id AND d.return_attempt IS NOT NULL AND d.return_attempt<>NEW.attempt_id
 AND (json_extract(p.terms_json,'$.use')='once' OR NOT EXISTS (
  SELECT 1 FROM profile_review_attempts a WHERE a.id=d.return_attempt AND a.state='used'
 ))
)
BEGIN SELECT RAISE(ABORT,'wrong presentation'); END;
