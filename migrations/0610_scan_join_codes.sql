-- A door's join code (scanning-setup rethink, D2): a short-lived capability a device redeems at /scan/pair to
-- join one scanning session. Only the keyed hash of the code is stored; the code itself is shown once at mint.
CREATE TABLE scan_join_codes (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  session_id TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  family TEXT NOT NULL CHECK (family IN ('staff', 'guest')),
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  FOREIGN KEY (session_id, org_id) REFERENCES scanning_sessions (id, org_id) ON DELETE CASCADE
);
CREATE INDEX scan_join_codes_session ON scan_join_codes (org_id, session_id);
