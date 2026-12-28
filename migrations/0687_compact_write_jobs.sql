-- The job's intent is fixed before a device sees it or an issuer reserves an image.
ALTER TABLE nfc_tag_jobs ADD COLUMN compact INTEGER NOT NULL DEFAULT 0 CHECK (
  compact = 0 OR (compact = 1 AND mode = 'test' AND kind = 'write'
    AND created_by_type = 'user' AND pass_id IS NOT NULL AND binding = 'pass'
    AND lock = 'none' AND target_count = 1)
);

CREATE TRIGGER nfc_tag_jobs_compact_fixed BEFORE UPDATE OF compact ON nfc_tag_jobs
WHEN NEW.compact IS NOT OLD.compact
BEGIN SELECT RAISE(ABORT, 'job_fixed'); END;

CREATE TRIGGER tag_record_issues_compact_job BEFORE INSERT ON tag_record_issues
WHEN EXISTS (
  SELECT 1 FROM nfc_tag_jobs j WHERE j.id = NEW.job_id AND j.org_id = NEW.org_id
    AND j.mode = NEW.mode AND j.compact = 0
)
BEGIN SELECT RAISE(ABORT, 'record job mismatch'); END;
