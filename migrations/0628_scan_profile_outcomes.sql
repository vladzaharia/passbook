-- A previously approved row without the originating customer session cannot authorize admission.
ALTER TABLE profile_decisions ADD COLUMN session_id_hash TEXT;
CREATE TRIGGER profile_decision_session BEFORE INSERT ON profile_decisions
WHEN NEW.session_id_hash IS NULL OR NOT EXISTS (SELECT 1 FROM sessions s
  WHERE s.id_hash=NEW.session_id_hash AND s.user_id=NEW.actor_user_id AND s.revoked_at IS NULL
    AND s.scope_org_id IS NULL AND s.amr='oidc' AND s.client='web'
    AND s.expires_at>NEW.created_at AND s.idle_expires_at>NEW.created_at)
BEGIN SELECT RAISE(ABORT, 'active decision session required'); END;

-- A Test session may opt into a stable location without changing its admission zones.
-- Missing, archived or out-of-tenant locations give no history, even on the same device.
CREATE VIEW profile_review_locations AS
SELECT s.id AS session_id,s.org_id,s.mode,z.id AS zone_id
FROM scanning_sessions s
JOIN scan_zones z ON z.org_id=s.org_id AND z.id=json_extract(s.settings,'$.profileHistoryZoneId')
WHERE s.mode='test' AND s.status='active' AND s.archived_at IS NULL AND s.deleted_at IS NULL
  AND z.archived_at IS NULL;

-- Only a separately authorized viewer may issue a receipt for the exact displayed decision.
CREATE TABLE profile_viewer_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  request_revision INTEGER NOT NULL,
  check_revision INTEGER NOT NULL,
  profile_revision INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  user_access_revision INTEGER NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id) ON DELETE CASCADE,
  history_zone_id TEXT REFERENCES scan_zones(id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL REFERENCES scan_staff(id) ON DELETE CASCADE,
  staff_auth_epoch INTEGER NOT NULL,
  actor_digest TEXT NOT NULL,
  viewed_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > viewed_at AND expires_at <= viewed_at + 15000),
  outcome TEXT CHECK (outcome IN ('matched','mismatch')),
  outcome_key TEXT,
  recorded_at INTEGER,
  CHECK ((outcome IS NULL AND outcome_key IS NULL AND recorded_at IS NULL)
      OR (outcome IS NOT NULL AND outcome_key IS NOT NULL AND recorded_at IS NOT NULL
        AND recorded_at >= viewed_at AND recorded_at < expires_at)),
  UNIQUE (org_id,mode,scanner_id,session_id,outcome_key),
  FOREIGN KEY (org_id,mode,pass_id,attempt_id) REFERENCES profile_review_attempts(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,request_id,decision_id) REFERENCES profile_decisions(org_id,mode,pass_id,request_id,id) ON DELETE CASCADE
);
CREATE INDEX profile_viewer_receipt_zone ON profile_viewer_receipts(history_zone_id);
CREATE INDEX profile_viewer_receipt_expiry ON profile_viewer_receipts(expires_at);
CREATE TRIGGER profile_viewer_receipt_issue BEFORE INSERT ON profile_viewer_receipts
WHEN NEW.outcome IS NOT NULL OR (NEW.history_zone_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM profile_review_locations site WHERE site.org_id=NEW.org_id AND site.mode=NEW.mode
    AND site.session_id=NEW.session_id AND site.zone_id=NEW.history_zone_id
)) OR NOT EXISTS (
  SELECT 1 FROM profile_review_attempts a JOIN profile_requests q ON q.id=a.request_id
  JOIN profile_decisions d ON d.id=NEW.decision_id AND d.request_id=q.id AND d.operation='accept'
  JOIN scan_staff st ON st.id=NEW.staff_id AND st.org_id=a.org_id AND st.auth_epoch=NEW.staff_auth_epoch
  JOIN scanners s ON s.id=NEW.scanner_id AND s.org_id=a.org_id AND s.mode=a.mode AND s.staff_id=st.id
  JOIN scanning_devices sd ON sd.scanner_id=s.id AND sd.session_id=NEW.session_id
  WHERE a.id=NEW.attempt_id AND a.request_id=NEW.request_id AND a.state='waiting'
    AND a.expires_at>=NEW.expires_at AND q.state='approved' AND q.revision=NEW.request_revision
    AND d.request_revision=q.revision AND d.check_revision=NEW.check_revision AND st.disabled_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'viewer receipt unavailable'); END;
CREATE TRIGGER profile_viewer_receipt_once BEFORE UPDATE ON profile_viewer_receipts
WHEN OLD.outcome IS NOT NULL OR NEW.outcome IS NULL OR OLD.id<>NEW.id OR OLD.org_id<>NEW.org_id
  OR OLD.mode<>NEW.mode OR OLD.pass_id<>NEW.pass_id OR OLD.attempt_id<>NEW.attempt_id OR OLD.request_id<>NEW.request_id
  OR OLD.decision_id<>NEW.decision_id OR OLD.request_revision<>NEW.request_revision OR OLD.check_revision<>NEW.check_revision
  OR OLD.profile_revision<>NEW.profile_revision OR OLD.recovery_epoch<>NEW.recovery_epoch OR OLD.user_access_revision<>NEW.user_access_revision
  OR OLD.scanner_id<>NEW.scanner_id OR OLD.session_id<>NEW.session_id OR OLD.staff_id<>NEW.staff_id
  OR OLD.history_zone_id IS NOT NEW.history_zone_id
  OR OLD.staff_auth_epoch<>NEW.staff_auth_epoch OR OLD.actor_digest<>NEW.actor_digest
  OR OLD.viewed_at<>NEW.viewed_at OR OLD.expires_at<>NEW.expires_at
BEGIN SELECT RAISE(ABORT, 'viewer receipt already spent'); END;
CREATE TRIGGER profile_review_authorize BEFORE UPDATE OF state ON profile_review_attempts
WHEN NEW.state='ready' AND NOT EXISTS (
  SELECT 1 FROM profile_viewer_receipts r WHERE r.attempt_id=OLD.id AND r.outcome='matched')
BEGIN SELECT RAISE(ABORT, 'viewer confirmation required'); END;
