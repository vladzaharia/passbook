-- Org sign-on: one in-flight sign-in per row (single use, 10 minutes; deleted when the callback reads it) and the
-- identity a person's IdP subject is linked to, per org and issuer.
CREATE TABLE org_sso_flows (
  state_hash TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  config_version INTEGER NOT NULL,
  issuer TEXT NOT NULL,
  client_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  redirect_path TEXT,
  browser_binding_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('sign_in', 'test', 'step_up')),
  -- The admin who started a test, or the person a step-up is for; null for a sign-in.
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX org_sso_flows_org ON org_sso_flows (org_id);
CREATE INDEX org_sso_flows_user ON org_sso_flows (user_id);
CREATE INDEX org_sso_flows_expiry ON org_sso_flows (expires_at);

CREATE TABLE org_sso_identities (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_sign_in_at INTEGER,
  PRIMARY KEY (org_id, issuer, subject)
);
CREATE INDEX org_sso_identities_user ON org_sso_identities (user_id);
