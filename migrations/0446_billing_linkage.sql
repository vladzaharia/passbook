-- One customer, many orgs (C12, AD11). The detector's findings: a set of orgs that share an org admin, a contact,
-- a signing identity or a non-freemail admin domain. A platform admin combines them on one bill or dismisses the
-- flag; a decided finding is never rewritten by the job. `org_ids` is a sorted JSON array.
CREATE TABLE billing_linkage_findings (
  id TEXT PRIMARY KEY,
  signal TEXT NOT NULL CHECK (signal IN ('admin', 'contact', 'identity', 'domain')),
  signal_key TEXT NOT NULL,
  org_ids TEXT NOT NULL CHECK (json_valid(org_ids)),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'combined', 'dismissed')),
  payer_org_id TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT,
  UNIQUE (signal, signal_key)
);
CREATE INDEX billing_linkage_findings_status ON billing_linkage_findings (status, first_seen_at);
