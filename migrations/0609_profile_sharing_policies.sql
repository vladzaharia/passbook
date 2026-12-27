-- Test policy versions are immutable; retirement cannot be reversed.
CREATE TABLE profile_sharing_policies (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  policy_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  terms_json TEXT NOT NULL CHECK (json_valid(terms_json))
    CHECK (json_extract(terms_json, '$.policyId') IS policy_id
      AND json_extract(terms_json, '$.version') IS version),
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  retired_at INTEGER,
  PRIMARY KEY (org_id, mode, policy_id, version)
);
CREATE TRIGGER profile_sharing_policies_immutable
BEFORE UPDATE ON profile_sharing_policies
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.policy_id IS NOT OLD.policy_id OR NEW.version IS NOT OLD.version
  OR NEW.terms_json IS NOT OLD.terms_json OR NEW.approved_by IS NOT OLD.approved_by
  OR NEW.approved_at IS NOT OLD.approved_at OR OLD.retired_at IS NOT NULL
  OR NEW.retired_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'profile policy version is immutable');
END;
CREATE TRIGGER profile_sharing_policies_no_delete
BEFORE DELETE ON profile_sharing_policies
WHEN EXISTS (SELECT 1 FROM orgs WHERE id = OLD.org_id)
BEGIN
  SELECT RAISE(ABORT, 'profile policy version cannot be deleted');
END;

-- Evaluate the pinned references in the same write as release, including rollback.
CREATE TRIGGER profile_sharing_release_guard BEFORE INSERT ON template_releases
WHEN EXISTS (
  SELECT 1 FROM template_versions v
  WHERE v.template_id = NEW.template_id AND v.version = NEW.version
    AND json_type(v.manifest, '$.scan.profileChecks') IS NOT NULL
    AND (
      json_type(v.manifest, '$.scan.profileChecks') != 'array'
      OR json_array_length(v.manifest, '$.scan.profileChecks') > 16
      OR (json_array_length(v.manifest, '$.scan.profileChecks') > 0 AND NEW.mode != 'test')
      OR EXISTS (
        SELECT 1 FROM json_each(v.manifest, '$.scan.profileChecks') c
        JOIN profile_sharing_policies p ON p.org_id = NEW.org_id AND p.mode = NEW.mode
          AND p.policy_id = json_extract(c.value, '$.policyId')
          AND p.version = json_extract(c.value, '$.policyVersion')
        GROUP BY json_extract(p.terms_json, '$.familyId'), json_extract(p.terms_json, '$.action')
        HAVING count(*) > 1
      )
      OR EXISTS (
        SELECT 1 FROM json_each(v.manifest, '$.scan.profileChecks') c
        WHERE c.type != 'object'
          OR json_type(c.value, '$.policyId') != 'text'
          OR json_type(c.value, '$.policyVersion') != 'integer'
          OR json_type(c.value, '$.required') NOT IN ('true', 'false')
          OR json_type(c.value, '$.askAt') != 'text'
          OR NOT EXISTS (
            SELECT 1 FROM profile_sharing_policies p
            WHERE p.org_id = NEW.org_id AND p.mode = NEW.mode AND p.retired_at IS NULL
              AND p.policy_id = json_extract(c.value, '$.policyId')
              AND p.version = json_extract(c.value, '$.policyVersion')
              AND EXISTS (SELECT 1 FROM json_each(p.terms_json, '$.allowedRequired') r
                WHERE r.value = json_extract(c.value, '$.required'))
              AND EXISTS (SELECT 1 FROM json_each(p.terms_json, '$.allowedAskAt') t
                WHERE t.value = json_extract(c.value, '$.askAt'))
          )
      )
    )
)
BEGIN SELECT RAISE(ABORT, 'profile sharing policy unavailable'); END;
