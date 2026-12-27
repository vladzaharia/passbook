-- The snapshot is a complete signed dictionary and denial sequence. Prior snapshots remain immutable.
CREATE TABLE tag_record_catalogs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode = 'test'),
  trust_id TEXT NOT NULL REFERENCES tag_record_trust(id),
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  issued_at INTEGER NOT NULL,
  watermark INTEGER NOT NULL CHECK (watermark >= 0),
  author TEXT NOT NULL,
  author_membership TEXT NOT NULL,
  author_revision INTEGER NOT NULL,
  proposed_at INTEGER NOT NULL,
  approver TEXT,
  approved_at INTEGER,
  CHECK ((approver IS NULL) = (approved_at IS NULL)),
  CHECK (approver IS NULL OR approver <> author),
  UNIQUE (trust_id, issued_at)
);

CREATE INDEX tag_record_catalog_head ON tag_record_catalogs(trust_id, approved_at, issued_at);
CREATE TRIGGER tag_record_catalog_insert BEFORE INSERT ON tag_record_catalogs
BEGIN
  SELECT RAISE(ABORT, 'record_catalog_pending') WHERE NEW.approver IS NOT NULL;
  SELECT RAISE(ABORT, 'record_catalog_trust') WHERE NOT EXISTS (
    SELECT 1 FROM tag_record_trust t WHERE t.id = NEW.trust_id AND t.org_id = NEW.org_id
      AND t.mode = NEW.mode AND t.approved_at IS NOT NULL AND t.compromised_at IS NULL);
END;
CREATE TRIGGER tag_record_catalog_transition BEFORE UPDATE ON tag_record_catalogs
BEGIN
  SELECT RAISE(ABORT, 'record_catalog_fixed') WHERE
    OLD.id <> NEW.id OR OLD.org_id <> NEW.org_id OR OLD.mode <> NEW.mode OR
    OLD.trust_id <> NEW.trust_id OR OLD.digest <> NEW.digest OR OLD.snapshot <> NEW.snapshot OR
    OLD.author <> NEW.author OR OLD.author_membership <> NEW.author_membership OR
    OLD.author_revision <> NEW.author_revision OR OLD.proposed_at <> NEW.proposed_at OR
    OLD.issued_at <> NEW.issued_at OR OLD.watermark <> NEW.watermark;
  SELECT RAISE(ABORT, 'record_catalog_state') WHERE OLD.approver IS NOT NULL OR NEW.approver IS NULL;
  SELECT RAISE(ABORT, 'record_catalog_replay') WHERE EXISTS (
    SELECT 1 FROM tag_record_catalogs c WHERE c.trust_id = OLD.trust_id AND c.approved_at IS NOT NULL
      AND (c.issued_at >= NEW.issued_at OR c.watermark > NEW.watermark));
END;
