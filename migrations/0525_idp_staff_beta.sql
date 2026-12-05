-- Staff and Beta in the main Worker's Polaris ID side (access-roles R4b): `staff` and `beta` join the targets of
-- `idp_target_state` and `idp_drift`, so offboarding can remove them and a beta grant is a valid target. Both tables are
-- rebuilt with the CHECK widened (rows copied to _keep_*, dropped, recreated, restored, triggers recreated word for
-- word from 0356 after the rows). Neither is referenced by a foreign key. `idp_groups` gets the reserved keys.

-- Refuse to run while an `idp_groups` row already uses a key this migration reserves: the check fails and the
-- migration rolls back and stays unapplied until the group is dealt with by hand.
CREATE TABLE idp_staff_beta_guard (n INTEGER NOT NULL CHECK (n = 0));
INSERT INTO idp_staff_beta_guard (n) SELECT count(*) FROM idp_groups WHERE key IN ('staff', 'beta');
DROP TABLE idp_staff_beta_guard;

-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_idp_target_state AS SELECT * FROM idp_target_state;
CREATE TABLE _keep_idp_drift AS SELECT * FROM idp_drift;
DROP TABLE idp_target_state;
DROP TABLE idp_drift;

CREATE TABLE idp_target_state (
  subject TEXT NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('console', 'developer', 'support', 'personal', 'staff', 'beta')
    OR (target GLOB 'g:[a-z]*' AND substr(target, 3) NOT GLOB '*[^a-z0-9_]*' AND length(target) BETWEEN 4 AND 42)),
  user_id TEXT REFERENCES users(id),
  observed INTEGER CHECK (observed IN (0, 1)),
  presence TEXT NOT NULL DEFAULT 'none' CHECK (presence IN ('none', 'passbook', 'external')),
  held_at INTEGER,
  applied_at INTEGER,
  observed_at INTEGER,
  error_code TEXT,
  PRIMARY KEY (subject, target)
);
CREATE INDEX idp_target_state_user ON idp_target_state(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idp_target_state_held ON idp_target_state(target) WHERE held_at IS NOT NULL;

CREATE TABLE idp_drift (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  subject TEXT NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('console', 'developer', 'support', 'personal', 'staff', 'beta')
    OR (target GLOB 'g:[a-z]*' AND substr(target, 3) NOT GLOB '*[^a-z0-9_]*' AND length(target) BETWEEN 4 AND 42)),
  kind TEXT NOT NULL CHECK (kind IN ('missing', 'unexpected', 'external_added', 'owner_removed',
    'disabled_in_idp', 'admin_changed', 'unknown_member', 'apply_failed')),
  found_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolution TEXT,
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
CREATE INDEX idp_drift_open ON idp_drift(found_at) WHERE resolved_at IS NULL;
CREATE INDEX idp_drift_subject ON idp_drift(subject, target) WHERE resolved_at IS NULL;
CREATE INDEX idp_drift_run ON idp_drift(run_id);
CREATE INDEX idp_drift_user ON idp_drift(user_id);

INSERT INTO idp_target_state SELECT * FROM _keep_idp_target_state;
INSERT INTO idp_drift SELECT * FROM _keep_idp_drift;
DROP TABLE _keep_idp_target_state;
DROP TABLE _keep_idp_drift;

CREATE TRIGGER idp_drift_immutable BEFORE UPDATE ON idp_drift
WHEN NEW.id IS NOT OLD.id OR NEW.run_id IS NOT OLD.run_id OR NEW.user_id IS NOT OLD.user_id
  OR NEW.subject IS NOT OLD.subject OR NEW.target IS NOT OLD.target OR NEW.kind IS NOT OLD.kind
  OR NEW.found_at IS NOT OLD.found_at
  OR (OLD.resolved_at IS NOT NULL AND (NEW.resolved_at IS NOT OLD.resolved_at OR NEW.resolution IS NOT OLD.resolution))
BEGIN SELECT RAISE(ABORT, 'immutable drift'); END;
CREATE TRIGGER idp_drift_no_delete BEFORE DELETE ON idp_drift
BEGIN SELECT RAISE(ABORT, 'immutable drift'); END;
CREATE TRIGGER idp_drift_no_replace BEFORE INSERT ON idp_drift
WHEN EXISTS (SELECT 1 FROM idp_drift WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: idp_drift.id'); END;
-- rebuild:end

CREATE TRIGGER idp_groups_reserved_staff BEFORE INSERT ON idp_groups
WHEN NEW.key = 'staff'
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: reserved group key'); END;
CREATE TRIGGER idp_groups_reserved_beta BEFORE INSERT ON idp_groups
WHEN NEW.key = 'beta'
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: reserved group key'); END;
