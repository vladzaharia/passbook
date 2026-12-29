-- A rolling scan also covers accounts restored behind the current cursor.
CREATE TABLE people_reconciliation (
  singleton INTEGER NOT NULL PRIMARY KEY CHECK (singleton = 1),
  revision INTEGER NOT NULL DEFAULT 1,
  after_user_id TEXT NOT NULL DEFAULT '',
  next_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO people_reconciliation (singleton) VALUES (1);

-- users.status is checked live. Its access revision also moves on reactivation,
-- so a grant from before a disable/enable cycle can never become valid again.
CREATE TRIGGER people_account_authority
AFTER UPDATE OF access_revision, primary_email ON users
WHEN NEW.access_revision IS NOT OLD.access_revision OR NEW.primary_email IS NOT OLD.primary_email
BEGIN
  UPDATE people SET recovery_epoch = recovery_epoch + 1 WHERE user_id = NEW.id;
END;

CREATE TRIGGER people_email_removed
AFTER DELETE ON user_emails
BEGIN
  UPDATE people SET recovery_epoch = recovery_epoch + 1 WHERE user_id = OLD.user_id;
END;

CREATE TRIGGER people_identity_removed
AFTER DELETE ON auth_identities
BEGIN
  UPDATE people SET recovery_epoch = recovery_epoch + 1 WHERE user_id = OLD.user_id;
END;

-- An erased profile retains a tombstone while the account exists. A user FK cascade
-- executes after its parent is removed, so deleting the account still removes the row.
CREATE TRIGGER people_no_recreate
BEFORE DELETE ON people
WHEN EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id)
BEGIN
  SELECT RAISE(ABORT, 'people: erase the profile in place');
END;
-- An account can be enabled after its page was scanned. Wake the scanner and
-- invalidate that page, so its stale cursor cannot skip the newly eligible row.
CREATE TRIGGER people_reconciliation_wake
AFTER UPDATE OF status ON users
WHEN OLD.status = 'disabled' AND NEW.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM people WHERE user_id = NEW.id)
  AND NOT EXISTS (SELECT 1 FROM auth_identities WHERE user_id = NEW.id AND provider = 'breakglass')
BEGIN
  UPDATE people_reconciliation SET next_at = 0, revision = revision + 1,
    after_user_id = CASE WHEN NEW.id <= after_user_id THEN '' ELSE after_user_id END
    WHERE singleton = 1;
END;
