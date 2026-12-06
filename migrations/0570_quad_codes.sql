-- QuadCodes: the 8-character typed code of a pass, print or guest. Nothing stores the code: a row holds its keyed
-- reference, and display recomputes the code from the full key. A retired row keeps its reference for good, so a
-- code is never handed out twice.

CREATE TABLE pass_quad_codes (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  source TEXT NOT NULL CHECK (source IN ('pass', 'print', 'guest')),
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  print_id TEXT REFERENCES pass_prints (id) ON DELETE CASCADE,
  quad_ref TEXT NOT NULL,
  -- Bumped on each rotation of the full key; the salt (0-7) only separates collisions.
  gen INTEGER NOT NULL DEFAULT 0 CHECK (gen >= 0),
  salt INTEGER NOT NULL DEFAULT 0 CHECK (salt BETWEEN 0 AND 7),
  key_version INTEGER NOT NULL CHECK (key_version > 0),
  expires_at INTEGER,
  retired_at INTEGER,
  created_at INTEGER NOT NULL,
  CHECK ((source = 'print') = (print_id IS NOT NULL)),
  UNIQUE (org_id, mode, quad_ref)
);
CREATE UNIQUE INDEX pass_quad_codes_live ON pass_quad_codes (pass_id, source, COALESCE(print_id, ''))
  WHERE retired_at IS NULL;
CREATE INDEX pass_quad_codes_pass ON pass_quad_codes (pass_id);
CREATE INDEX pass_quad_codes_print ON pass_quad_codes (print_id) WHERE print_id IS NOT NULL;

CREATE TRIGGER pass_quad_codes_owner BEFORE INSERT ON pass_quad_codes
WHEN NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'quad_code_pass_org'); END;

CREATE TRIGGER pass_quad_codes_developer_no_live BEFORE INSERT ON pass_quad_codes
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER pass_quad_codes_owner_update BEFORE UPDATE OF pass_id ON pass_quad_codes
WHEN NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'quad_code_pass_org'); END;

CREATE TRIGGER pass_quad_codes_retired_fixed BEFORE UPDATE OF retired_at ON pass_quad_codes
WHEN OLD.retired_at IS NOT NULL AND NEW.retired_at IS NOT OLD.retired_at
BEGIN SELECT RAISE(ABORT, 'a retired quad code stays retired'); END;

CREATE TRIGGER pass_quad_codes_fixed BEFORE UPDATE OF id, org_id, mode, source, print_id, quad_ref, gen, salt, key_version, created_at ON pass_quad_codes
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.source IS NOT OLD.source
  OR NEW.print_id IS NOT OLD.print_id OR NEW.quad_ref IS NOT OLD.quad_ref
  OR NEW.gen IS NOT OLD.gen OR NEW.salt IS NOT OLD.salt OR NEW.key_version IS NOT OLD.key_version
  OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'pass_quad_codes is immutable but for retirement and a print moving to another pass'); END;

-- Rolling (LiveCode) locator: Q4 fills these.
ALTER TABLE pass_rolling ADD COLUMN quad_loc_ref TEXT;
ALTER TABLE pass_rolling ADD COLUMN quad_loc_version INTEGER;
CREATE INDEX pass_rolling_quad_loc ON pass_rolling (org_id, mode, quad_loc_ref);

CREATE TABLE pass_rolling_quad_marks (
  pass_id TEXT PRIMARY KEY REFERENCES passes (id) ON DELETE CASCADE,
  step INTEGER NOT NULL CHECK (step >= 0),
  updated_at INTEGER NOT NULL
);
-- A new seed starts the typed marks over, as it does for the other channels.
CREATE TRIGGER pass_rolling_seed_resets_quad_marks AFTER UPDATE OF handle_ref ON pass_rolling
WHEN NEW.handle_ref IS NOT OLD.handle_ref
BEGIN DELETE FROM pass_rolling_quad_marks WHERE pass_id = NEW.pass_id; END;

-- Guest codes are rows of pass_quad_codes with source 'guest'; the old table goes with its triggers.
DROP TRIGGER IF EXISTS pass_guest_codes_developer_no_live;
DROP TRIGGER IF EXISTS pass_guest_codes_developer_no_live_update;
DROP TABLE IF EXISTS pass_guest_codes;
