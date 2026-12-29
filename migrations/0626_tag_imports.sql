-- Separate organization recipient keys, never the device's ordinary code-seal key.
CREATE TABLE scan_tag_seal_keys (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  kid INTEGER NOT NULL CHECK (kid BETWEEN 0 AND 255),
  public_key TEXT NOT NULL,
  kek_version INTEGER NOT NULL,
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  valid_from INTEGER NOT NULL,
  valid_until INTEGER NOT NULL CHECK (valid_until > valid_from),
  revoked_at INTEGER,
  UNIQUE (org_id, mode, kid)
);

-- Hold the protected evidence and its disposition. Plain tag data never enters reporting.
CREATE TABLE scan_tag_imports (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('test','live')),
  scanner_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  operation_id TEXT NOT NULL,
  request_digest TEXT NOT NULL CHECK (length(request_digest) = 64),
  evidence_digest TEXT CHECK (evidence_digest IS NULL OR length(evidence_digest) = 64),
  sequence INTEGER CHECK (sequence > 0),
  sealed TEXT NOT NULL CHECK (length(sealed) BETWEEN 1 AND 4096),
  disposition TEXT NOT NULL CHECK (disposition IN ('verified','rejected','gap')),
  decision TEXT NOT NULL CHECK (decision IN ('refused','listed','unverified')),
  decided_level TEXT CHECK (decided_level = 'basic'),
  sun_check TEXT CHECK (sun_check IN ('missing','bad')),
  disputed INTEGER NOT NULL DEFAULT 0 CHECK (disputed IN (0,1)),
  client_ts INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  UNIQUE (org_id, mode, scanner_id, operation_id),
  UNIQUE (org_id, mode, scanner_id, generation, sequence),
  UNIQUE (org_id, mode, evidence_digest)
);
CREATE INDEX scan_tag_imports_stream ON scan_tag_imports(org_id, mode, scanner_id, generation, disputed);

CREATE TRIGGER scan_tag_import_report AFTER INSERT ON scan_tag_imports
BEGIN
  INSERT INTO scan_offline_reads(id, actor_key, idempotency_key, org_id, mode, scanner_id,
    door, outcome, reason, conflict, client_ts, recorded_ts, synced_at)
  VALUES (NEW.id, 's:' || NEW.scanner_id, NEW.operation_id, NEW.org_id, NEW.mode,
    NEW.scanner_id, NEW.decision, 'heads_up', 'tag_import_' || NEW.disposition,
    NEW.decision <> 'refused' AND NEW.disposition <> 'verified',
    NEW.client_ts, NEW.client_ts, NEW.received_at);
END;

CREATE TRIGGER scan_tag_import_transition BEFORE UPDATE ON scan_tag_imports
BEGIN
  SELECT RAISE(ABORT, 'tag_import_fixed') WHERE
    NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.mode <> OLD.mode
    OR NEW.scanner_id <> OLD.scanner_id OR NEW.generation <> OLD.generation
    OR NEW.operation_id <> OLD.operation_id OR NEW.request_digest <> OLD.request_digest
    OR NEW.evidence_digest IS NOT OLD.evidence_digest OR NEW.sequence IS NOT OLD.sequence
    OR NEW.sealed <> OLD.sealed OR NEW.decision <> OLD.decision
    OR NEW.decided_level IS NOT OLD.decided_level OR NEW.sun_check IS NOT OLD.sun_check
    OR NEW.client_ts <> OLD.client_ts OR NEW.received_at <> OLD.received_at;
  SELECT RAISE(ABORT, 'tag_import_state') WHERE
    NEW.disputed < OLD.disputed OR (OLD.disposition <> 'gap' AND NEW.disposition <> OLD.disposition)
    OR (OLD.disputed = 1 AND NEW.disposition <> OLD.disposition);
END;
CREATE TRIGGER scan_tag_import_update_report AFTER UPDATE ON scan_tag_imports
BEGIN
  UPDATE scan_offline_reads SET
    reason = CASE WHEN NEW.disputed THEN 'tag_import_disputed' ELSE 'tag_import_' || NEW.disposition END,
    conflict = NEW.disputed OR (NEW.decision <> 'refused' AND NEW.disposition <> 'verified')
  WHERE id = NEW.id AND org_id = NEW.org_id AND mode = NEW.mode;
END;
