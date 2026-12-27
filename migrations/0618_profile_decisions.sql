CREATE UNIQUE INDEX profile_requests_scope_id ON profile_requests(org_id, mode, pass_id, id);

CREATE UNIQUE INDEX profile_sharing_family_scope ON profile_sharing_families(org_id, mode, family_id, recipient_id, action);

CREATE TABLE profile_checks (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  subject_id TEXT NOT NULL,
  family_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  action TEXT NOT NULL,
  suppressed INTEGER NOT NULL CHECK (suppressed IN (0, 1)),
  required_lock INTEGER NOT NULL DEFAULT 0 CHECK (required_lock IN (0, 1)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  CHECK (required_lock = 0 OR suppressed = 1),
  UNIQUE (org_id, mode, subject_id, family_id, recipient_id, action),
  FOREIGN KEY (org_id, mode, subject_id) REFERENCES credential_subjects(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, family_id, recipient_id, action) REFERENCES profile_sharing_families(org_id, mode, family_id, recipient_id, action) ON DELETE CASCADE
);

CREATE TABLE profile_decisions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  operation TEXT NOT NULL CHECK (operation IN ('accept', 'decline', 'withdraw')),
  notice_digest TEXT NOT NULL,
  body_digest TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  request_revision INTEGER NOT NULL CHECK (request_revision > 0),
  check_revision INTEGER NOT NULL CHECK (check_revision > 0),
  created_at INTEGER NOT NULL,
  UNIQUE (org_id, mode, pass_id, request_id, id),
  UNIQUE (org_id, mode, actor_user_id, key_hash),
  FOREIGN KEY (org_id, mode, pass_id, request_id) REFERENCES profile_requests(org_id, mode, pass_id, id) ON DELETE CASCADE
);

CREATE TABLE profile_grant_fields (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  output TEXT NOT NULL,
  field_version TEXT NOT NULL,
  assurance TEXT NOT NULL CHECK (assurance IN ('self', 'endpoint', 'verified')),
  UNIQUE (decision_id, output),
  FOREIGN KEY (org_id, mode, pass_id, request_id, decision_id) REFERENCES profile_decisions(org_id, mode, pass_id, request_id, id) ON DELETE CASCADE
);

CREATE TABLE profile_access_events (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  FOREIGN KEY (org_id, mode, pass_id, request_id, decision_id) REFERENCES profile_decisions(org_id, mode, pass_id, request_id, id) ON DELETE CASCADE
);
CREATE TRIGGER profile_decisions_immutable BEFORE UPDATE ON profile_decisions
BEGIN SELECT RAISE(ABORT, 'profile decision is immutable'); END;
CREATE TRIGGER profile_grant_fields_immutable BEFORE UPDATE ON profile_grant_fields
BEGIN SELECT RAISE(ABORT, 'profile grant field is immutable'); END;
CREATE TRIGGER profile_checks_revision BEFORE UPDATE ON profile_checks
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.subject_id IS NOT OLD.subject_id
  OR NEW.family_id IS NOT OLD.family_id OR NEW.recipient_id IS NOT OLD.recipient_id
  OR NEW.action IS NOT OLD.action OR NEW.revision != OLD.revision + 1
BEGIN SELECT RAISE(ABORT, 'invalid profile check revision'); END;
