-- Managed vendor webhooks (X8). One row per hook a connector registered at the vendor for one connection.
-- `hook_id` is the vendor's id, not a secret; the callback URL is rebuilt from the connection id and never stored.
CREATE TABLE connection_hook_registrations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  hook_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  expires_at INTEGER,
  registered_at INTEGER NOT NULL,
  renewed_at INTEGER,
  UNIQUE (connection_id, hook_id)
) WITHOUT ROWID;
CREATE INDEX connection_hook_registrations_org ON connection_hook_registrations (org_id);
CREATE INDEX connection_hook_registrations_expiry ON connection_hook_registrations (expires_at)
  WHERE expires_at IS NOT NULL;
