-- The relationship and request are exact. A delegate receives one action, never account access.
CREATE TABLE person_delegations (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  pass_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL CHECK (relationship_generation > 0),
  request_id TEXT NOT NULL REFERENCES profile_requests(id) ON DELETE CASCADE,
  delegate_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('list','preview','accept','decline','grant','withdraw')),
  purpose TEXT NOT NULL,
  audience_ref TEXT NOT NULL,
  outputs_json TEXT NOT NULL CHECK (json_valid(outputs_json) AND json_type(outputs_json) = 'array'),
  invitation_hash TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at INTEGER NOT NULL,
  accepted_at INTEGER,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  revoked_at INTEGER,
  CHECK ((delegate_user_id IS NULL) = (accepted_at IS NULL)),
  CHECK (accepted_at IS NULL OR (accepted_at >= created_at AND accepted_at < expires_at)),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  FOREIGN KEY (org_id, mode, pass_id, relationship_id, relationship_generation)
    REFERENCES profile_relationships(org_id, mode, pass_id, id, relationship_generation) ON DELETE CASCADE
);
CREATE INDEX person_delegations_actor ON person_delegations(delegate_user_id, org_id, mode, request_id, action);
CREATE INDEX person_delegations_relationship ON person_delegations(org_id, mode, relationship_id, revoked_at);
CREATE TRIGGER person_delegations_proof BEFORE INSERT ON person_delegations
WHEN NEW.delegate_user_id IS NOT NULL OR NEW.revision <> 1 OR NEW.revoked_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM profile_requests r JOIN pass_profile_policies p ON p.id = r.pass_policy_id
  JOIN profile_relationships rel ON rel.id = r.relationship_id
  WHERE r.id = NEW.request_id AND r.org_id = NEW.org_id AND r.mode = NEW.mode AND r.pass_id = NEW.pass_id
    AND r.relationship_id = NEW.relationship_id AND r.relationship_generation = NEW.relationship_generation
    AND rel.ended_at IS NULL AND json_extract(p.terms_json, '$.purpose') = NEW.purpose
    AND json_extract(p.terms_json, '$.recipientId') = NEW.audience_ref
    AND json_extract(p.terms_json, '$.outputs') = NEW.outputs_json
)
BEGIN SELECT RAISE(ABORT, 'invalid delegation scope'); END;

CREATE TRIGGER person_delegations_transition BEFORE UPDATE ON person_delegations
WHEN OLD.revoked_at IS NOT NULL OR NEW.revision IS NOT OLD.revision + 1
 OR NEW.id IS NOT OLD.id OR NEW.pass_id IS NOT OLD.pass_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
 OR NEW.request_id IS NOT OLD.request_id OR NEW.relationship_id IS NOT OLD.relationship_id
 OR NEW.relationship_generation IS NOT OLD.relationship_generation OR NEW.action IS NOT OLD.action
 OR NEW.purpose IS NOT OLD.purpose OR NEW.audience_ref IS NOT OLD.audience_ref
 OR NEW.outputs_json IS NOT OLD.outputs_json OR NEW.invitation_hash IS NOT OLD.invitation_hash
 OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
 OR NOT ((NEW.revoked_at IS NOT NULL AND NEW.delegate_user_id IS OLD.delegate_user_id AND NEW.accepted_at IS OLD.accepted_at)
   OR (NEW.revoked_at IS NULL AND OLD.delegate_user_id IS NULL AND NEW.delegate_user_id IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'invalid delegation transition'); END;

CREATE TRIGGER person_delegations_close AFTER UPDATE OF ended_at ON profile_relationships
WHEN NEW.ended_at IS NOT NULL
BEGIN
  UPDATE person_delegations SET revoked_at = max(created_at, NEW.ended_at), revision = revision + 1
  WHERE org_id = NEW.org_id AND mode = NEW.mode AND relationship_id = NEW.id AND revoked_at IS NULL;
END;
