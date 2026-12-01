-- Kiosk guest codes and hosts (kiosk-architecture.md K4, K-D8, K-D14, K-D15). Both tables carry `org_id` and `mode`.
-- A guest code is stored only as a keyed digest; the code itself lives in the pass's `guestCode` field.
-- `pass_id` has no foreign key: the row is reserved before the pass row is written, and a row that outlives its
-- pass (a failed issue, a deleted pass) is removed by the expiry hook.

CREATE TABLE pass_guest_codes (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  code_digest TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (org_id, mode, code_digest)
);
CREATE INDEX pass_guest_codes_pass ON pass_guest_codes (pass_id);
CREATE INDEX pass_guest_codes_expiry ON pass_guest_codes (expires_at);

CREATE TABLE scan_hosts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  display_name TEXT NOT NULL,
  email TEXT NOT NULL,
  notify INTEGER NOT NULL DEFAULT 1 CHECK (notify IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL
);
CREATE INDEX scan_hosts_org ON scan_hosts (org_id, mode, id DESC);
