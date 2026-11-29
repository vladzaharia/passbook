-- Help and approval requests between scan devices (staff-device-architecture §6, §9.2).
CREATE TABLE scan_help_requests (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  session_id TEXT NOT NULL,
  zone_id TEXT,
  requester_scanner_id TEXT NOT NULL,
  requester_staff_id TEXT,
  requester_role TEXT CHECK (requester_role IS NULL OR requester_role IN ('door', 'desk', 'manager')),
  kind TEXT NOT NULL CHECK (kind IN ('approval', 'help')),
  topic TEXT NOT NULL CHECK (topic IN ('act', 'let_in_again', 'cooldown', 'capacity', 'access', 'tag_confirm', 'undo', 'kiosk_admit', 'kiosk_help', 'scanner_help', 'approve_as_review')),
  needs TEXT NOT NULL CHECK (needs IN ('manager', 'desk')),
  request_hash TEXT,
  pass_id TEXT,
  template_id TEXT,
  scan_id TEXT,
  reason_code TEXT,
  action_id TEXT,
  action_kind TEXT,
  amount REAL,
  max REAL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'claimed', 'approved', 'used', 'denied', 'handled', 'cancelled', 'expired')),
  level TEXT NOT NULL DEFAULT 'normal' CHECK (level IN ('normal', 'escalated')),
  raised_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_by_staff_id TEXT,
  claimed_by_scanner_id TEXT,
  claimed_at INTEGER,
  decided_by_staff_id TEXT,
  decided_by_scanner_id TEXT,
  decided_by_user_id TEXT,
  decided_auth_epoch INTEGER,
  decided_at INTEGER,
  deny_reason TEXT CHECK (deny_reason IS NULL OR deny_reason IN ('not_eligible', 'see_desk', 'already_used', 'other')),
  resolved_by TEXT CHECK (resolved_by IS NULL OR resolved_by IN ('responder', 'pin', 'auto', 'admin', 'requester')),
  grant_expires_at INTEGER,
  used_scan_id TEXT,
  used_at INTEGER,
  idempotency_key TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  UNIQUE (requester_scanner_id, idempotency_key)
);
CREATE INDEX scan_help_session_state ON scan_help_requests (org_id, mode, session_id, state, raised_at);
CREATE INDEX scan_help_requester_state ON scan_help_requests (requester_scanner_id, state);
CREATE INDEX scan_help_lapsed ON scan_help_requests (state, expires_at);

ALTER TABLE scans ADD COLUMN help_request_id TEXT;
-- Whether a session lets devices ask another device's staff to approve (default on).
ALTER TABLE scanning_sessions ADD COLUMN remote_approvals INTEGER NOT NULL DEFAULT 1 CHECK (remote_approvals IN (0, 1));

CREATE TRIGGER scan_help_requests_developer_no_live BEFORE INSERT ON scan_help_requests
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- Turning remote approvals off changes who may approve, so it moves the session's config epoch.
DROP TRIGGER scanning_sessions_config_epoch;
CREATE TRIGGER scanning_sessions_config_epoch AFTER UPDATE OF status, accepts, settings, time_zone, org_id, mode, hours, hold, remote_approvals ON scanning_sessions
WHEN NEW.config_epoch = OLD.config_epoch AND (NEW.status IS NOT OLD.status OR NEW.accepts IS NOT OLD.accepts OR NEW.settings IS NOT OLD.settings OR NEW.time_zone IS NOT OLD.time_zone OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.hours IS NOT OLD.hours OR NEW.hold IS NOT OLD.hold OR NEW.remote_approvals IS NOT OLD.remote_approvals)
BEGIN UPDATE scanning_sessions SET config_epoch = config_epoch + 1 WHERE rowid = NEW.rowid; END;
