-- Evidence recipients and roster signers use independent keys, lifetimes and AAD.
ALTER TABLE scan_tag_seal_keys ADD COLUMN purpose TEXT NOT NULL DEFAULT 'seal'
  CHECK (purpose IN ('seal','roster'));
CREATE INDEX scan_tag_valid_keys ON scan_tag_seal_keys(org_id, mode, purpose, valid_from)
  WHERE revoked_at IS NULL;
CREATE INDEX tag_record_issues_distribution ON tag_record_issues(org_id, mode, catalog_id, state, expires_at);
