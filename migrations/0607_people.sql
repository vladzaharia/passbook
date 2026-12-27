-- Private account anchor. Personal values and organization grants live separately.
CREATE TABLE people (
  id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'erased')),
  recovery_epoch INTEGER NOT NULL DEFAULT 1 CHECK (typeof(recovery_epoch) = 'integer' AND recovery_epoch >= 1),
  profile_revision INTEGER NOT NULL DEFAULT 0 CHECK (typeof(profile_revision) = 'integer' AND profile_revision >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TRIGGER people_fixed_columns
BEFORE UPDATE OF id, user_id, created_at ON people
WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'people: immutable account binding');
END;

CREATE TRIGGER people_revision_guard
BEFORE UPDATE OF recovery_epoch, profile_revision, status ON people
WHEN NEW.recovery_epoch < OLD.recovery_epoch OR NEW.profile_revision < OLD.profile_revision
  OR (NEW.status IS NOT OLD.status AND (NEW.recovery_epoch <= OLD.recovery_epoch OR OLD.status = 'erased'))
BEGIN
  SELECT RAISE(ABORT, 'people: invalid revision');
END;
