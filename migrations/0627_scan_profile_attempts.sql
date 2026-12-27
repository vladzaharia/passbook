-- A pass without a required question stays on the ordinary path. The marker is monotonic because
-- attached terms are immutable, including on a later release. An optional question never sets it.
ALTER TABLE passes ADD COLUMN profile_required INTEGER NOT NULL DEFAULT 0 CHECK (profile_required IN (0,1));
UPDATE passes SET profile_required = 1 WHERE id IN (
  SELECT pass_id FROM pass_profile_policies WHERE required = 1
);
CREATE TRIGGER scan_required_policy_attach AFTER INSERT ON pass_profile_policies
WHEN NEW.required = 1
BEGIN
  UPDATE passes SET profile_required = 1 WHERE id = NEW.pass_id AND org_id = NEW.org_id AND mode = NEW.mode
    AND profile_required = 0;
END;
CREATE TRIGGER scan_required_policy_fence BEFORE UPDATE OF profile_required ON passes
WHEN NEW.profile_required <> OLD.profile_required AND (NEW.profile_required <> 1 OR NOT EXISTS (
  SELECT 1 FROM pass_profile_policies p WHERE p.pass_id = OLD.id AND p.org_id = OLD.org_id
    AND p.mode = OLD.mode AND p.required = 1))
BEGIN SELECT RAISE(ABORT, 'required policy marker is immutable'); END;

CREATE TABLE profile_review_attempts (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL CHECK (relationship_generation > 0),
  policy_epoch INTEGER NOT NULL CHECK (policy_epoch > 0),
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id) ON DELETE CASCADE,
  operation_key TEXT NOT NULL,
  actor_digest TEXT NOT NULL,
  input_digest TEXT NOT NULL,
  action_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting','ready','closed','used')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  UNIQUE (org_id, mode, scanner_id, session_id, operation_key),
  UNIQUE (org_id, mode, pass_id, id),
  FOREIGN KEY (org_id, mode, pass_id, relationship_id, relationship_generation)
    REFERENCES profile_relationships(org_id, mode, pass_id, id, relationship_generation) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, pass_id, request_id)
    REFERENCES profile_requests(org_id, mode, pass_id, id) ON DELETE CASCADE
);
CREATE INDEX profile_attempts_request ON profile_review_attempts(org_id, mode, request_id, expires_at);
CREATE INDEX profile_attempts_expiry ON profile_review_attempts(expires_at);
CREATE TRIGGER profile_attempts_scope BEFORE INSERT ON profile_review_attempts
WHEN NEW.state <> 'waiting' OR NOT EXISTS (
  SELECT 1 FROM profile_requests r JOIN passes p ON p.id = r.pass_id
    JOIN pass_profile_policy_epochs e ON e.pass_id = r.pass_id
    JOIN scanners s ON s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode
    JOIN scanning_sessions ss ON ss.id = NEW.session_id AND ss.org_id = NEW.org_id AND ss.mode = NEW.mode
  WHERE r.id = NEW.request_id AND r.org_id = NEW.org_id AND r.mode = NEW.mode AND r.pass_id = NEW.pass_id
    AND r.relationship_id = NEW.relationship_id AND r.relationship_generation = NEW.relationship_generation
    AND p.owner_generation = NEW.owner_generation AND p.credential_generation = NEW.credential_generation
    AND p.lifecycle_generation = NEW.lifecycle_generation AND e.epoch = NEW.policy_epoch
    AND p.profile_required = 1 AND ss.status = 'active')
BEGIN SELECT RAISE(ABORT, 'profile attempt scope mismatch'); END;
CREATE TRIGGER profile_attempts_transition BEFORE UPDATE ON profile_review_attempts
WHEN NEW.id <> OLD.id OR NEW.pass_id <> OLD.pass_id OR NEW.org_id <> OLD.org_id OR NEW.mode <> OLD.mode
  OR NEW.request_id <> OLD.request_id OR NEW.relationship_id <> OLD.relationship_id
  OR NEW.relationship_generation <> OLD.relationship_generation OR NEW.policy_epoch <> OLD.policy_epoch
  OR NEW.owner_generation <> OLD.owner_generation OR NEW.credential_generation <> OLD.credential_generation
  OR NEW.lifecycle_generation <> OLD.lifecycle_generation OR NEW.action_id <> OLD.action_id
  OR NEW.scanner_id <> OLD.scanner_id OR NEW.session_id <> OLD.session_id OR NEW.operation_key <> OLD.operation_key
  OR NEW.actor_digest <> OLD.actor_digest OR NEW.input_digest <> OLD.input_digest
  OR NEW.created_at <> OLD.created_at OR NEW.expires_at <> OLD.expires_at
  OR NOT ((OLD.state = 'waiting' AND NEW.state IN ('ready','closed'))
      OR (OLD.state = 'ready' AND NEW.state IN ('used','closed')))
BEGIN SELECT RAISE(ABORT, 'profile attempt transition rejected'); END;
