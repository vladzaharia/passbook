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
  source TEXT NOT NULL DEFAULT 'issued' CHECK (source IN ('issued', 'reviewed_attachment')),
  reviewed_by TEXT,
  attachment_key TEXT,
  attachment_policy_epoch INTEGER,
  attachment_owner_generation INTEGER,
  CHECK ((source = 'issued' AND reviewed_by IS NULL AND attachment_key IS NULL AND attachment_policy_epoch IS NULL AND attachment_owner_generation IS NULL) OR (source = 'reviewed_attachment' AND reviewed_by IS NOT NULL AND attachment_key IS NOT NULL AND attachment_policy_epoch IS NOT NULL AND attachment_policy_epoch >= 0 AND attachment_owner_generation IS NOT NULL AND attachment_owner_generation > 0)),
  UNIQUE (org_id, mode, pass_id, id),
  UNIQUE (org_id, mode, pass_id, action, family_id),
  FOREIGN KEY (org_id, mode, pass_id) REFERENCES passes(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, policy_id, policy_version)
    REFERENCES profile_sharing_policies(org_id, mode, policy_id, version) ON DELETE CASCADE
);
CREATE TABLE pass_profile_policy_epochs (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  epoch INTEGER NOT NULL CHECK (epoch > 0),
  PRIMARY KEY (org_id, mode, pass_id),
  FOREIGN KEY (org_id, mode, pass_id) REFERENCES passes(org_id, mode, id) ON DELETE CASCADE
);
CREATE TRIGGER pass_profile_policy_epochs_monotonic BEFORE UPDATE ON pass_profile_policy_epochs
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.epoch != OLD.epoch + 1
BEGIN SELECT RAISE(ABORT, 'invalid profile policy epoch'); END;
CREATE TRIGGER pass_profile_policy_epochs_no_delete BEFORE DELETE ON pass_profile_policy_epochs
WHEN EXISTS (SELECT 1 FROM passes WHERE id = OLD.pass_id)
BEGIN SELECT RAISE(ABORT, 'profile policy epoch cannot be deleted'); END;
CREATE TRIGGER pass_profile_policies_epoch AFTER INSERT ON pass_profile_policies
BEGIN
  INSERT INTO pass_profile_policy_epochs (org_id, mode, pass_id, epoch)
    VALUES (NEW.org_id, NEW.mode, NEW.pass_id, 1)
    ON CONFLICT (org_id, mode, pass_id) DO UPDATE SET epoch = epoch + 1;
END;
CREATE TRIGGER pass_profile_policies_no_delete BEFORE DELETE ON pass_profile_policies
WHEN EXISTS (SELECT 1 FROM passes WHERE id = OLD.pass_id)
BEGIN SELECT RAISE(ABORT, 'pass profile policy cannot be deleted'); END;
CREATE UNIQUE INDEX pass_profile_policies_attachment_key ON pass_profile_policies(org_id, mode, pass_id, attachment_key) WHERE attachment_key IS NOT NULL;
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
