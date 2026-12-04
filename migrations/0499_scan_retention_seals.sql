-- Detect, not prevent: one append-only seal per retention proof, with a gapless sequence. The seal has no foreign key,
-- so it outlives its scan; only a signed purge (written by the retention sweep with the delete) lets it go.
-- A daily audit (`scan.retention_audit`) checks the sequence, the proofs against their seals and signs a checkpoint.
CREATE TABLE scan_retention_seals (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  proof_mac TEXT NOT NULL CHECK (length(proof_mac) = 64 AND proof_mac NOT GLOB '*[^0-9a-f]*')
);
CREATE INDEX scan_retention_seals_scope ON scan_retention_seals (org_id, mode, seq);

CREATE TABLE scan_retention_purges (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  seqs TEXT NOT NULL CHECK (json_valid(seqs)),
  receipt_id TEXT NOT NULL,
  mac TEXT NOT NULL CHECK (length(mac) = 64 AND mac NOT GLOB '*[^0-9a-f]*')
);

-- One row per sequence a purge names, so the lookup by sequence is a point read. The audit checks each row
-- against the signed `seqs` of its purge.
CREATE TABLE scan_retention_purged (
  seq INTEGER PRIMARY KEY,
  purge_id TEXT NOT NULL
);
CREATE INDEX scan_retention_purged_purge ON scan_retention_purged (purge_id);

CREATE TABLE scan_retention_checkpoints (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  max_seq INTEGER NOT NULL,
  sealed INTEGER NOT NULL,
  purged INTEGER NOT NULL,
  latched INTEGER NOT NULL,
  mac TEXT NOT NULL CHECK (length(mac) = 64 AND mac NOT GLOB '*[^0-9a-f]*')
);

CREATE TRIGGER scan_retention_seals_append_only BEFORE UPDATE ON scan_retention_seals
BEGIN
  SELECT RAISE(ABORT, 'scan retention seal is append only');
END;
CREATE TRIGGER scan_retention_seals_purge_only BEFORE DELETE ON scan_retention_seals
WHEN NOT EXISTS (SELECT 1 FROM scan_retention_purged d JOIN scan_retention_purges p ON p.id = d.purge_id
  WHERE d.seq = OLD.seq AND p.org_id = OLD.org_id AND p.mode = OLD.mode)
BEGIN
  SELECT RAISE(ABORT, 'scan retention seal leaves only with a signed purge');
END;
CREATE TRIGGER scan_retention_purges_append_only BEFORE UPDATE ON scan_retention_purges
BEGIN
  SELECT RAISE(ABORT, 'scan retention purge is append only');
END;
CREATE TRIGGER scan_retention_purges_no_delete BEFORE DELETE ON scan_retention_purges
BEGIN
  SELECT RAISE(ABORT, 'scan retention purge is append only');
END;
CREATE TRIGGER scan_retention_purged_append_only BEFORE UPDATE ON scan_retention_purged
BEGIN
  SELECT RAISE(ABORT, 'scan retention purge is append only');
END;
CREATE TRIGGER scan_retention_purged_no_delete BEFORE DELETE ON scan_retention_purged
BEGIN
  SELECT RAISE(ABORT, 'scan retention purge is append only');
END;
CREATE TRIGGER scan_retention_checkpoints_append_only BEFORE UPDATE ON scan_retention_checkpoints
BEGIN
  SELECT RAISE(ABORT, 'scan retention checkpoint is append only');
END;
CREATE TRIGGER scan_retention_checkpoints_no_delete BEFORE DELETE ON scan_retention_checkpoints
BEGIN
  SELECT RAISE(ABORT, 'scan retention checkpoint is append only');
END;

-- Proofs written before the seals existed are sealed in a fixed order, so the sequence starts gapless.
INSERT INTO scan_retention_seals (scan_id, org_id, mode, proof_mac)
SELECT scan_id, org_id, mode, mac FROM scan_retention_proofs ORDER BY scan_id;
