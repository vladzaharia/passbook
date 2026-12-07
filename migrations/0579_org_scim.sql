-- Org team sync (SCIM): one bearer token per org, sealed, and the directory users and groups it has pushed.
-- members.sync: Enterprise and up; the registry holds the same values (held equal by a test).
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'members.sync', '0'),
  ('starter', 'members.sync', '0'),
  ('standard', 'members.sync', '0'),
  ('business', 'members.sync', '0'),
  ('premium', 'members.sync', '0'),
  ('enterprise', 'members.sync', '1'),
  ('legacy', 'members.sync', '1'),
  ('developer', 'members.sync', '0'),
  ('personal', 'members.sync', '0');
INSERT OR IGNORE INTO entitlement_value_ranks (key, value, rank) VALUES
  ('members.sync', '0', 0),
  ('members.sync', '1', 1);

CREATE TABLE org_scim_tokens (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  kek_version INTEGER NOT NULL,
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE UNIQUE INDEX org_scim_tokens_active ON org_scim_tokens (org_id) WHERE revoked_at IS NULL;

-- kind 'user': user_id is the person once linked. kind 'group': members holds the SCIM ids of its users (a JSON
-- array); roles come with the group mapping.
CREATE TABLE org_scim_links (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  scim_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('user', 'group')),
  external_id TEXT,
  email TEXT,
  display_name TEXT,
  user_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  members TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, scim_id)
);
CREATE INDEX org_scim_links_user ON org_scim_links (org_id, kind, email);
