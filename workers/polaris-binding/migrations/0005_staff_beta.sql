-- Allow the staff and beta roles as grant targets. SQLite cannot alter a CHECK, so rebuild idp_grants.
CREATE TABLE idp_grants_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('console', 'developer', 'support', 'personal', 'staff', 'beta') OR target GLOB 'g:[a-z]*'),
  source TEXT NOT NULL CHECK (source IN ('signup', 'added', 'override')),
  ref TEXT,
  token_id TEXT REFERENCES idp_signups (token_id),
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  removed_at INTEGER,
  removed_reason TEXT
) STRICT;

INSERT INTO idp_grants_new (id, subject, target, source, ref, token_id, created_at, confirmed_at, removed_at, removed_reason)
SELECT id, subject, target, source, ref, token_id, created_at, confirmed_at, removed_at, removed_reason FROM idp_grants;

DROP TABLE idp_grants;

ALTER TABLE idp_grants_new RENAME TO idp_grants;

CREATE UNIQUE INDEX idp_grants_live ON idp_grants (subject, target) WHERE removed_at IS NULL;
