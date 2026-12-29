-- Issuer-only reservations. Keep revoked and uncertain signatures charged until expiry.
CREATE TABLE tag_record_issues (
  id TEXT PRIMARY KEY CHECK (length(id) = 64),
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  binding_id TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  assignment_generation INTEGER NOT NULL,
  credential_id TEXT NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  catalog_id TEXT NOT NULL REFERENCES tag_record_catalogs(id),
  job_id TEXT NOT NULL,
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 65535),
  actor TEXT NOT NULL,
  request_digest TEXT NOT NULL CHECK (length(request_digest) = 64),
  handle TEXT NOT NULL CHECK (length(handle) = 16),
  serial INTEGER NOT NULL CHECK (serial BETWEEN 1 AND 65535),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 48 AND 146),
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > issued_at),
  state TEXT NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'signed', 'revoked')),
  signature TEXT,
  CHECK ((state = 'signed') = (signature IS NOT NULL)),
  CHECK (signature IS NULL OR length(signature) = 128),
  UNIQUE (org_id, mode, job_id, step),
  UNIQUE (org_id, mode, handle, serial),
  UNIQUE (org_id, mode, binding_id, serial),
  FOREIGN KEY (org_id, mode, binding_id) REFERENCES credential_bindings(org_id, mode, id),
  FOREIGN KEY (org_id, mode, assignment_id, assignment_generation)
    REFERENCES carrier_assignments(org_id, mode, id, generation),
  FOREIGN KEY (org_id, mode, credential_id) REFERENCES carrier_environments(org_id, mode, id)
);

CREATE INDEX tag_record_exposure ON tag_record_issues(org_id, mode, binding_id, expires_at);

CREATE TRIGGER tag_record_issue_reserve BEFORE INSERT ON tag_record_issues
BEGIN
  SELECT RAISE(ABORT, 'record_reservation') WHERE NEW.state <> 'reserved' OR NEW.serial <> 1 + coalesce((
    SELECT max(serial) FROM tag_record_issues
    WHERE org_id = NEW.org_id AND mode = NEW.mode AND binding_id = NEW.binding_id), 0);
  SELECT RAISE(ABORT, 'record_handle') WHERE EXISTS (
    SELECT 1 FROM tag_record_issues
    WHERE org_id = NEW.org_id AND mode = NEW.mode
      AND ((binding_id = NEW.binding_id AND handle <> NEW.handle)
        OR (handle = NEW.handle AND binding_id <> NEW.binding_id)));
  SELECT RAISE(ABORT, 'record_exposure') WHERE EXISTS (
    SELECT 1 FROM tag_record_issues
    WHERE org_id = NEW.org_id AND mode = NEW.mode AND binding_id = NEW.binding_id
      AND expires_at > NEW.issued_at);
END;

CREATE TRIGGER tag_record_issue_transition BEFORE UPDATE ON tag_record_issues
BEGIN
  SELECT RAISE(ABORT, 'record_fixed') WHERE
    NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.mode <> OLD.mode
    OR NEW.binding_id <> OLD.binding_id OR NEW.credential_id <> OLD.credential_id
    OR NEW.assignment_id <> OLD.assignment_id OR NEW.assignment_generation <> OLD.assignment_generation
    OR NEW.owner_generation <> OLD.owner_generation OR NEW.credential_generation <> OLD.credential_generation
    OR NEW.catalog_id <> OLD.catalog_id OR NEW.job_id <> OLD.job_id OR NEW.step <> OLD.step
    OR NEW.actor <> OLD.actor OR NEW.request_digest <> OLD.request_digest
    OR NEW.handle <> OLD.handle OR NEW.serial <> OLD.serial OR NEW.body <> OLD.body
    OR NEW.issued_at <> OLD.issued_at OR NEW.expires_at <> OLD.expires_at;
  SELECT RAISE(ABORT, 'record_state') WHERE OLD.state = 'revoked' OR NEW.state = 'reserved'
    OR (OLD.state = 'signed' AND NEW.state <> 'revoked');
END;
