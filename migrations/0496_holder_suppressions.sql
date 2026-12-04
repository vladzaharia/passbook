-- Erased holders: a keyed digest of the mailbox, so a connection sync or an import does not issue the pass again.
CREATE TABLE holder_suppressions (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  email_digest TEXT NOT NULL,
  request_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, email_digest)
);
