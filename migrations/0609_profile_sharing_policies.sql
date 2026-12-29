-- Test policy versions are immutable; retirement cannot be reversed.
CREATE TABLE profile_sharing_families (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  family_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  action TEXT NOT NULL,
  use_kind TEXT NOT NULL,
  PRIMARY KEY (org_id, mode, family_id),
  UNIQUE (org_id, mode, recipient_id, purpose, action, use_kind)
);
CREATE TRIGGER profile_sharing_families_fixed BEFORE UPDATE ON profile_sharing_families
BEGIN SELECT RAISE(ABORT, 'profile policy family is immutable'); END;
CREATE TRIGGER profile_sharing_families_no_delete BEFORE DELETE ON profile_sharing_families
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'profile policy family cannot be deleted'); END;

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
CREATE TRIGGER profile_sharing_policies_family_guard BEFORE INSERT ON profile_sharing_policies
WHEN json_type(NEW.terms_json, '$.familyId') IS NOT 'text'
  OR json_type(NEW.terms_json, '$.recipientId') IS NOT 'text'
  OR json_type(NEW.terms_json, '$.purpose') IS NOT 'text'
  OR json_type(NEW.terms_json, '$.action') IS NOT 'text'
  OR json_type(NEW.terms_json, '$.use') IS NOT 'text'
  OR EXISTS (
    SELECT 1 FROM profile_sharing_families f WHERE f.org_id = NEW.org_id AND f.mode = NEW.mode
      AND ((f.family_id = json_extract(NEW.terms_json, '$.familyId') AND
        (f.recipient_id IS NOT json_extract(NEW.terms_json, '$.recipientId') OR f.purpose IS NOT json_extract(NEW.terms_json, '$.purpose')
         OR f.action IS NOT json_extract(NEW.terms_json, '$.action') OR f.use_kind IS NOT json_extract(NEW.terms_json, '$.use')))
      OR (f.recipient_id = json_extract(NEW.terms_json, '$.recipientId') AND f.purpose = json_extract(NEW.terms_json, '$.purpose')
        AND f.action = json_extract(NEW.terms_json, '$.action') AND f.use_kind = json_extract(NEW.terms_json, '$.use')
        AND f.family_id != json_extract(NEW.terms_json, '$.familyId')))
  )
BEGIN SELECT RAISE(ABORT, 'profile policy family conflict'); END;
CREATE TRIGGER profile_sharing_policies_family_create AFTER INSERT ON profile_sharing_policies
BEGIN
  INSERT INTO profile_sharing_families (org_id, mode, family_id, recipient_id, purpose, action, use_kind)
  VALUES (NEW.org_id, NEW.mode, json_extract(NEW.terms_json, '$.familyId'), json_extract(NEW.terms_json, '$.recipientId'),
    json_extract(NEW.terms_json, '$.purpose'), json_extract(NEW.terms_json, '$.action'), json_extract(NEW.terms_json, '$.use'))
  ON CONFLICT (org_id, mode, family_id) DO NOTHING;
END;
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
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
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
