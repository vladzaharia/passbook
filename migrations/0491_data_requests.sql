-- Holder data requests: a subject key for dedupe (admin requests have no user), who verified an
-- on-behalf request, and the erasure job's phase marks.
ALTER TABLE data_requests ADD COLUMN subject_key TEXT;
ALTER TABLE data_requests ADD COLUMN verified_by TEXT
  CHECK (verified_by IS NULL OR verified_by IN ('in_person', 'email_link', 'contract', 'other'));
ALTER TABLE data_requests ADD COLUMN phase TEXT
  CHECK (phase IS NULL OR phase IN ('passes', 'scrub', 'receipt'));
ALTER TABLE data_requests ADD COLUMN erased_counts TEXT;

ALTER TABLE data_request_passes ADD COLUMN phase TEXT NOT NULL DEFAULT 'pending'
  CHECK (phase IN ('pending', 'voided', 'retired', 'deleted', 'scrubbed'));

DROP INDEX data_requests_one_open;
CREATE UNIQUE INDEX data_requests_one_open ON data_requests (org_id, subject_key, kind)
  WHERE state IN ('open', 'erasing', 'on_hold') AND subject_key IS NOT NULL;
