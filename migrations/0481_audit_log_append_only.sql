-- audit_log is append-only. No UPDATE. A DELETE is allowed only for what the audit retention job removes
-- (modules/audit/repo-retention.ts): rows older than the 365-day floor of `retention.auditDays` and of every
-- plan epoch (AUDIT_BOUNDS.floor), and never rows of an org under an active legal hold. The org purge keeps
-- audit_log (PURGE_KEEP), so it needs no allowance.
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'immutable audit log');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
-- The 364-day threshold must stay looser than every legitimate cutoff: unixepoch() has whole-second
-- resolution and the Worker clock differs from D1's, so an exact 365 days would abort the job at the boundary.
WHEN OLD.at >= (unixepoch() * 1000 - 364 * 86400000)
  OR (OLD.org_id IS NOT NULL AND EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = OLD.org_id AND h.released_at IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'immutable audit log');
END;

-- REPLACE deletes the old row without firing DELETE triggers (recursive_triggers is off), so refuse an id that exists.
CREATE TRIGGER audit_log_no_replace BEFORE INSERT ON audit_log
WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM audit_log WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'immutable audit log');
END;
