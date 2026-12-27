CREATE TABLE pass_profile_policies (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  release_id TEXT NOT NULL REFERENCES template_releases(id),
  policy_id TEXT NOT NULL,
  policy_version INTEGER NOT NULL CHECK (policy_version > 0),
  family_id TEXT NOT NULL,
  action TEXT NOT NULL,
  required INTEGER NOT NULL CHECK (required IN (0, 1)),
  ask_at TEXT NOT NULL CHECK (ask_at IN ('when_added', 'first_scan')),
  terms_json TEXT NOT NULL CHECK (json_valid(terms_json)),
  created_at INTEGER NOT NULL,
  UNIQUE (org_id, mode, pass_id, id),
  UNIQUE (org_id, mode, pass_id, action, family_id),
  FOREIGN KEY (org_id, mode, pass_id) REFERENCES passes(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, policy_id, policy_version)
    REFERENCES profile_sharing_policies(org_id, mode, policy_id, version) ON DELETE CASCADE
);
CREATE INDEX pass_profile_policies_policy ON pass_profile_policies(org_id, mode, policy_id, policy_version);
CREATE TRIGGER pass_profile_policies_immutable BEFORE UPDATE ON pass_profile_policies
BEGIN SELECT RAISE(ABORT, 'pass profile policy is immutable'); END;

CREATE TABLE profile_requests (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  pass_id TEXT NOT NULL,
  pass_policy_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL CHECK (relationship_generation > 0),
  state TEXT NOT NULL CHECK (state IN ('upcoming', 'pending', 'approved', 'declined', 'withdrawn', 'used', 'expired')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at INTEGER NOT NULL,
  UNIQUE (org_id, mode, pass_policy_id, relationship_id, relationship_generation),
  FOREIGN KEY (org_id, mode, pass_id, pass_policy_id)
    REFERENCES pass_profile_policies(org_id, mode, pass_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, pass_id, relationship_id, relationship_generation)
    REFERENCES profile_relationships(org_id, mode, pass_id, id, relationship_generation) ON DELETE CASCADE
);
CREATE INDEX profile_requests_relationship ON profile_requests(org_id, mode, relationship_id, relationship_generation);
