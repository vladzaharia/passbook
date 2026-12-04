-- Rolling badge codes (BL11): one sealed seed per rolling pass, and the step high-water mark per pass and channel.
-- Adds only. Sorts after 0460 (the highest on main when written); reads passes, orgs and the entitlement presets
-- (0248), nothing newer. The seed is an AES-GCM envelope (iv, wrapped_dek, ciphertext), never plaintext; handle_ref
-- is a keyed hash of the handle, so the table holds nothing that makes a code. pass_rolling_state (push schedule) is BL14's.

CREATE TABLE pass_rolling (
  pass_id TEXT PRIMARY KEY REFERENCES passes (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  kek_version INTEGER NOT NULL CHECK (kek_version > 0),
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  key_version INTEGER NOT NULL CHECK (key_version > 0), -- the KEK/MAC root version the master derives under
  handle_ref TEXT NOT NULL UNIQUE CHECK (handle_ref LIKE 'h1:%'),
  interval_s INTEGER NOT NULL CHECK (interval_s IN (60, 300, 600, 1800)),
  created_at INTEGER NOT NULL,
  rotated_at INTEGER
);
CREATE INDEX pass_rolling_org ON pass_rolling (org_id, mode);

-- The pass belongs to the org and mode the row names.
CREATE TRIGGER pass_rolling_insert BEFORE INSERT ON pass_rolling
WHEN NOT EXISTS (SELECT 1 FROM passes WHERE id = NEW.pass_id AND org_id = NEW.org_id AND mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'rolling_pass_org'); END;
-- A developer org holds no Live data.
CREATE TRIGGER pass_rolling_developer_no_live BEFORE INSERT ON pass_rolling
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER pass_rolling_fixed BEFORE UPDATE OF pass_id, org_id, mode, created_at ON pass_rolling
WHEN NEW.pass_id IS NOT OLD.pass_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'pass_rolling identity is immutable'); END;
-- A new seed (a new handle_ref) starts every channel's marks over. A rewrap or reseal re-encrypts the same seed
-- (new ciphertext, same handle_ref) and keeps them.
CREATE TRIGGER pass_rolling_seed_resets_marks AFTER UPDATE OF handle_ref ON pass_rolling
WHEN NEW.handle_ref IS NOT OLD.handle_ref
BEGIN DELETE FROM pass_rolling_marks WHERE pass_id = NEW.pass_id; END;

CREATE TABLE pass_rolling_marks (
  pass_id TEXT NOT NULL REFERENCES pass_rolling (pass_id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('G', 'S', 'A', 'W')),
  step INTEGER NOT NULL CHECK (step >= 0),
  PRIMARY KEY (pass_id, channel)
) WITHOUT ROWID;

-- passes.rolling: from Standard (Season Pass) up; the registry holds the same values (held equal by a test).
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'passes.rolling', '0'),
  ('starter', 'passes.rolling', '0'),
  ('standard', 'passes.rolling', '1'),
  ('business', 'passes.rolling', '1'),
  ('premium', 'passes.rolling', '1'),
  ('enterprise', 'passes.rolling', '1'),
  ('legacy', 'passes.rolling', '1'),
  ('developer', 'passes.rolling', '0');
INSERT OR IGNORE INTO entitlement_value_ranks (key, value, rank) VALUES
  ('passes.rolling', '0', 0),
  ('passes.rolling', '1', 1);
