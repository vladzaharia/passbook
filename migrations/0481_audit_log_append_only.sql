-- audit_log is append-only. No UPDATE. A DELETE is allowed only for what the audit retention job removes
-- (modules/audit/repo-retention.ts): rows older than the 365-day floor of `retention.auditDays` and of every
-- plan epoch (AUDIT_BOUNDS.floor), and never rows of an org under an active legal hold. The org purge keeps
-- audit_log (PURGE_KEEP), so it needs no allowance.
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'immutable audit log');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
WHEN OLD.at >= (CAST(unixepoch() AS INTEGER) * 1000 - 365 * 86400000)
  OR (OLD.org_id IS NOT NULL AND EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = OLD.org_id AND h.released_at IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'immutable audit log');
END;
