-- Kiosk agreements (kiosk-architecture.md K5, K-D10, K-D15, K-D19): an agreement or waiver, its versions (one
-- English text each) and the acceptances a walk-in records. Every table carries `org_id` and `mode`.
-- A published version never changes: the trigger below refuses to touch it, and an edit is a new version.
-- Deleting a pass deletes its acceptances (K-D10); the signature object in R2 goes with the retention hook.

CREATE TABLE scan_agreements (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  kind TEXT NOT NULL CHECK (kind IN ('agreement', 'waiver')),
  title TEXT NOT NULL,
  minors TEXT NOT NULL DEFAULT 'none' CHECK (minors IN ('none', 'guardian')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE INDEX scan_agreements_org ON scan_agreements (org_id, mode, id DESC);

CREATE TABLE scan_agreement_versions (
  id TEXT PRIMARY KEY,
  agreement_id TEXT NOT NULL REFERENCES scan_agreements (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  version INTEGER NOT NULL CHECK (version >= 1),
  title TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  requires_reaccept INTEGER NOT NULL DEFAULT 0 CHECK (requires_reaccept IN (0, 1)),
  created_at INTEGER NOT NULL,
  published_at INTEGER,
  UNIQUE (agreement_id, version)
);
CREATE INDEX scan_agreement_versions_org ON scan_agreement_versions (org_id, mode);

-- A version carries its agreement's org and mode.
CREATE TRIGGER scan_agreement_versions_tenant BEFORE INSERT ON scan_agreement_versions
WHEN NOT EXISTS (SELECT 1 FROM scan_agreements a WHERE a.id = NEW.agreement_id AND a.org_id = NEW.org_id AND a.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'agreement_version_tenant'); END;

-- Published versions are immutable. Only a draft may change, and a draft may be published once.
CREATE TRIGGER scan_agreement_versions_immutable BEFORE UPDATE ON scan_agreement_versions
WHEN OLD.published_at IS NOT NULL
  AND (NEW.title IS NOT OLD.title OR NEW.body IS NOT OLD.body OR NEW.version IS NOT OLD.version
    OR NEW.published_at IS NOT OLD.published_at OR NEW.requires_reaccept IS NOT OLD.requires_reaccept
    OR NEW.agreement_id IS NOT OLD.agreement_id)
BEGIN SELECT RAISE(ABORT, 'agreement_version_published'); END;

-- A published version cannot be deleted on its own. Deleting its agreement or its org (a cascade) leaves no
-- parent row by the time the version goes, and the org purge deletes it while the org is in purge: both pass.
CREATE TRIGGER scan_agreement_versions_no_delete BEFORE DELETE ON scan_agreement_versions
WHEN OLD.published_at IS NOT NULL
  AND EXISTS (SELECT 1 FROM scan_agreements a WHERE a.id = OLD.agreement_id)
  AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND NOT (o.status = 'deleted' AND o.purge_started_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'agreement_version_published'); END;

CREATE TABLE scan_agreement_acceptances (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES scan_agreement_versions (id) ON DELETE CASCADE,
  accepted_at INTEGER NOT NULL,
  scanner_id TEXT REFERENCES scanners (id) ON DELETE SET NULL,
  signer_role TEXT NOT NULL CHECK (signer_role IN ('self', 'guardian')),
  typed_name TEXT NOT NULL,
  minor_name TEXT,
  signature_key TEXT,
  signature_deleted_at INTEGER,
  CHECK ((signer_role = 'guardian') = (minor_name IS NOT NULL))
);
CREATE INDEX scan_agreement_acceptances_pass ON scan_agreement_acceptances (pass_id, accepted_at DESC);
CREATE INDEX scan_agreement_acceptances_version ON scan_agreement_acceptances (version_id);
CREATE INDEX scan_agreement_acceptances_org ON scan_agreement_acceptances (org_id, mode);

-- An acceptance carries its version's and its pass's org and mode.
CREATE TRIGGER scan_agreement_acceptances_tenant BEFORE INSERT ON scan_agreement_acceptances
WHEN NOT EXISTS (SELECT 1 FROM scan_agreement_versions v WHERE v.id = NEW.version_id AND v.org_id = NEW.org_id AND v.mode = NEW.mode AND v.published_at IS NOT NULL)
  OR NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'agreement_acceptance_tenant'); END;

CREATE INDEX scan_agreement_acceptances_scanner ON scan_agreement_acceptances (scanner_id);

CREATE TRIGGER scan_agreements_developer_no_live BEFORE INSERT ON scan_agreements
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scan_agreement_versions_developer_no_live BEFORE INSERT ON scan_agreement_versions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scan_agreement_acceptances_developer_no_live BEFORE INSERT ON scan_agreement_acceptances
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
