-- Billing accounts, subscriptions and purchases (C5). One account per org (payer defaults to itself), one active
-- subscription per org, purchases for add-ons. Written only by platform grants. The backfill is deterministic: ids
-- derive from the org id, times from the org row, the plan from its entitlements preset (catalog version 1).
CREATE TABLE billing_accounts (
  org_id TEXT PRIMARY KEY REFERENCES orgs (id) ON DELETE CASCADE,
  payer_org_id TEXT NOT NULL REFERENCES orgs (id),
  billable INTEGER NOT NULL CHECK (billable IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX billing_accounts_payer ON billing_accounts (payer_org_id);

CREATE TABLE billing_subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  catalog_version INTEGER NOT NULL REFERENCES catalog_versions (version),
  plan_id TEXT NOT NULL,
  interval TEXT NOT NULL CHECK (interval IN ('month', 'year')),
  status TEXT NOT NULL CHECK (status IN ('active', 'scheduled', 'ended')),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  hold_until INTEGER,
  term_ends_at INTEGER,
  change_kind TEXT NOT NULL CHECK (change_kind IN ('new', 'upgrade', 'downgrade', 'renewal', 'admin', 'auto_up')),
  previous_id TEXT REFERENCES billing_subscriptions (id),
  created_by TEXT
);
CREATE UNIQUE INDEX billing_subscriptions_active ON billing_subscriptions (org_id) WHERE status = 'active';
CREATE INDEX billing_subscriptions_org ON billing_subscriptions (org_id, starts_at);

CREATE TABLE billing_purchases (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  catalog_version INTEGER NOT NULL REFERENCES catalog_versions (version),
  addon_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('active', 'scheduled', 'ended', 'refunded')),
  renews INTEGER NOT NULL CHECK (renews IN (0, 1)),
  statement_line_id TEXT,
  created_by TEXT,
  idempotency_key TEXT NOT NULL UNIQUE
);
CREATE INDEX billing_purchases_org ON billing_purchases (org_id, status);

INSERT INTO billing_accounts (org_id, payer_org_id, billable, revision, created_at, updated_at)
SELECT o.id, o.id, CASE WHEN COALESCE(e.preset, 'legacy') IN ('legacy', 'developer') THEN 0 ELSE 1 END, 1, o.created_at, o.created_at
FROM orgs o
LEFT JOIN org_entitlements e ON e.org_id = o.id;

INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
SELECT 'sub-' || o.id, o.id, 1, COALESCE(e.preset, 'legacy'), 'month', 'active', o.created_at, 'new'
FROM orgs o
LEFT JOIN org_entitlements e ON e.org_id = o.id;
