-- OAuth for connectors (X7a). The core owns state, PKCE, the callback, single-flight refresh and revoke.
-- A flow row holds only the hash of its state; the PKCE verifier is sealed with envelope encryption.
CREATE TABLE oauth_flows (
  state_hash TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  connection_id TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  connector_type TEXT NOT NULL,
  -- The vendor URLs as they were at start; a later config edit cannot move where the secret goes.
  token_url TEXT NOT NULL,
  revoke_url TEXT,
  verifier_kek_version INTEGER,
  verifier_iv BLOB,
  verifier_wrapped_dek BLOB,
  verifier_ciphertext BLOB,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
) WITHOUT ROWID;
CREATE INDEX oauth_flows_expiry ON oauth_flows (expires_at);
CREATE INDEX oauth_flows_connection ON oauth_flows (connection_id);
CREATE INDEX oauth_flows_org ON oauth_flows (org_id);

-- One row per connected connection. The tokens are the `credentials` row whose id is the connection id.
-- `version` moves with every rotation; `lease_*` makes a refresh single-flight; `reconnect_at` is set when the vendor
-- refused the refresh token and only a new sign-in clears it.
CREATE TABLE connection_oauth (
  connection_id TEXT PRIMARY KEY REFERENCES connections (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  token_url TEXT NOT NULL,
  revoke_url TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  lease_owner TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  connected_at INTEGER NOT NULL,
  refreshed_at INTEGER,
  reconnect_at INTEGER
) WITHOUT ROWID;
CREATE INDEX connection_oauth_org ON connection_oauth (org_id);

-- The envelope a rotation replaced, kept 7 days in case the new one was lost after the vendor rotated.
CREATE TABLE connection_oauth_history (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  kek_version INTEGER NOT NULL,
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  retired_at INTEGER NOT NULL,
  purge_after INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX connection_oauth_history_connection ON connection_oauth_history (connection_id);
CREATE INDEX connection_oauth_history_org ON connection_oauth_history (org_id);
CREATE INDEX connection_oauth_history_purge ON connection_oauth_history (purge_after);
