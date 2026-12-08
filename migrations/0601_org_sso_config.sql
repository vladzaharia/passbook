-- Org sign-on config: one per org, with a sealed client secret, and the email domains it claims. A domain is
-- current while its last good DNS check is recent; the job in modules/org-sso/jobs.ts keeps that up.
CREATE TABLE org_sso_configs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL UNIQUE REFERENCES orgs(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'tested', 'enabled', 'enforced', 'suspended')),
  issuer TEXT NOT NULL,
  client_id TEXT NOT NULL,
  kek_version INTEGER NOT NULL,
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  tested_at INTEGER,
  tested_by TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE org_sso_domains (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  config_id TEXT NOT NULL REFERENCES org_sso_configs(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  token TEXT NOT NULL,
  verified_at INTEGER,
  last_checked_at INTEGER,
  last_ok_at INTEGER,
  error_since INTEGER,
  suspended_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (config_id, domain)
);
CREATE INDEX org_sso_domains_org ON org_sso_domains (org_id);
CREATE INDEX org_sso_domains_due ON org_sso_domains (last_checked_at);
-- A domain is verified for one org at a time.
CREATE UNIQUE INDEX org_sso_domains_verified ON org_sso_domains (domain) WHERE verified_at IS NOT NULL AND suspended_at IS NULL;
