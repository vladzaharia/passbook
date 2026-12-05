-- Detect, not prevent: one append-only seal per retention proof, with a gapless sequence. The seal has no foreign key,
-- so it outlives its scan; only a signed purge (written by the retention sweep with the delete) lets it go.
-- A daily audit (`scan.retention_audit`) checks the sequence, the proofs against their seals and signs a checkpoint
-- with a keyed sum over the seals, so a seal rewritten or moved to another sequence breaks the next run's sum.
CREATE TABLE scan_retention_seals (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  proof_mac TEXT NOT NULL CHECK (length(proof_mac) = 64 AND proof_mac NOT GLOB '*[^0-9a-f]*')
);
CREATE INDEX scan_retention_seals_scope ON scan_retention_seals (org_id, mode, seq);

-- `n` numbers purges gaplessly, so the audit reads only the purges written since its last checkpoint. The MAC
-- binds the id and the window: its mode and cutoff, which no sealed scan's id time may pass.
CREATE TABLE scan_retention_purges (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  cutoff INTEGER NOT NULL,
  seqs TEXT NOT NULL CHECK (json_valid(seqs)),
  receipt_id TEXT NOT NULL,
  mac TEXT NOT NULL CHECK (length(mac) = 64 AND mac NOT GLOB '*[^0-9a-f]*')
);

-- One row per sequence a purge names, with the purge's `n` and the seal's keyed hash `h`. The audit requires the
-- rows of each new purge to be exactly its signed `seqs`, and adds `h` into the sum in place of the seal.
CREATE TABLE scan_retention_purged (
  seq INTEGER PRIMARY KEY,
  purge_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  h TEXT NOT NULL CHECK (length(h) = 64 AND h NOT GLOB '*[^0-9a-f]*')
);
CREATE INDEX scan_retention_purged_n ON scan_retention_purged (n, seq);

-- One signed snapshot per audit run, findings or not: the sequence high-water mark, the live seals at or below
-- it and their keyed sum (`digest`), the newest purge, how many checkpoints came before, and the findings already
-- reported (`flagged`, as `<seq>:<kind>`).
CREATE TABLE scan_retention_checkpoints (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  max_seq INTEGER NOT NULL,
  purge_n INTEGER NOT NULL,
  sealed INTEGER NOT NULL,
  prior INTEGER NOT NULL,
  orphans INTEGER NOT NULL,
  findings INTEGER NOT NULL,
  digest TEXT NOT NULL CHECK (length(digest) = 64 AND digest NOT GLOB '*[^0-9a-f]*'),
  flagged TEXT NOT NULL CHECK (json_valid(flagged)),
  mac TEXT NOT NULL CHECK (length(mac) = 64 AND mac NOT GLOB '*[^0-9a-f]*')
);

-- An insert naming a key that is taken is refused: INSERT OR REPLACE would otherwise delete the old row without
-- firing the delete triggers (recursive triggers are off). A purged row must name a sequence its purge signed.
CREATE TRIGGER scan_retention_seals_insert_guard BEFORE INSERT ON scan_retention_seals
WHEN EXISTS (SELECT 1 FROM scan_retention_seals WHERE seq = NEW.seq)
  OR EXISTS (SELECT 1 FROM scan_retention_seals WHERE scan_id = NEW.scan_id)
BEGIN
  SELECT RAISE(ABORT, 'scan retention seal is append only');
END;
CREATE TRIGGER scan_retention_purges_insert_guard BEFORE INSERT ON scan_retention_purges
WHEN EXISTS (SELECT 1 FROM scan_retention_purges WHERE n = NEW.n)
  OR EXISTS (SELECT 1 FROM scan_retention_purges WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'scan retention purge is append only');
END;
CREATE TRIGGER scan_retention_purged_insert_guard BEFORE INSERT ON scan_retention_purged
WHEN EXISTS (SELECT 1 FROM scan_retention_purged WHERE seq = NEW.seq)
  OR NOT EXISTS (SELECT 1 FROM scan_retention_purges p WHERE p.id = NEW.purge_id AND p.n = NEW.n
    AND EXISTS (SELECT 1 FROM json_each(p.seqs) WHERE value = NEW.seq))
BEGIN
  SELECT RAISE(ABORT, 'scan retention purge is append only');
END;
CREATE TRIGGER scan_retention_checkpoints_insert_guard BEFORE INSERT ON scan_retention_checkpoints
WHEN EXISTS (SELECT 1 FROM scan_retention_checkpoints WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'scan retention checkpoint is append only');
END;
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

-- A developer org holds no Live row, whoever writes it (0156). Created last, so they fire before the checks above.
CREATE TRIGGER scan_retention_seals_developer_no_live BEFORE INSERT ON scan_retention_seals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scan_retention_purges_developer_no_live BEFORE INSERT ON scan_retention_purges
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- Proofs written before the seals existed are sealed in a fixed order, so the sequence starts gapless.
INSERT INTO scan_retention_seals (scan_id, org_id, mode, proof_mac)
SELECT scan_id, org_id, mode, mac FROM scan_retention_proofs ORDER BY scan_id;
