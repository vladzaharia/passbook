-- Billing statements (S1): one bookkeeping row per org and usage period, the statements the close rates, and their
-- lines. Periods copy the usage period's bounds and zone and never recompute them. Statements and lines are
-- money records: a purge keeps them (and the orgs stub they point at) for 7 years; periods are bookkeeping.

CREATE TABLE billing_periods (
  org_id TEXT NOT NULL REFERENCES orgs(id),
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  time_zone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  due_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_code TEXT,
  statement_id TEXT,
  closed_at INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, start_ms),
  FOREIGN KEY (org_id, start_ms) REFERENCES usage_periods(org_id, start_ms),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE UNIQUE INDEX billing_periods_month ON billing_periods(org_id, month);
CREATE INDEX billing_periods_due ON billing_periods(due_at) WHERE status = 'open';

CREATE TABLE billing_statements (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  kind TEXT NOT NULL CHECK (kind IN ('period','final','one_off','credit_note')),
  period_key TEXT NOT NULL,
  reissue INTEGER NOT NULL DEFAULT 0 CHECK (reissue >= 0),
  replaces_id TEXT REFERENCES billing_statements(id),
  status TEXT NOT NULL DEFAULT 'rated'
    CHECK (status IN ('rated','approved','issued','paid','void','uncollectible')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  period_start_ms INTEGER NOT NULL,
  period_end_ms INTEGER NOT NULL CHECK (period_end_ms >= period_start_ms),
  time_zone TEXT NOT NULL,
  zone_fallback INTEGER NOT NULL DEFAULT 0 CHECK (zone_fallback IN (0,1)),
  catalog_version INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  subtotal_minor INTEGER NOT NULL,
  credits_minor INTEGER NOT NULL,
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  rating_input_hash TEXT NOT NULL CHECK (length(rating_input_hash) = 64),
  rater_version INTEGER NOT NULL,
  evidence_json TEXT NOT NULL,
  note TEXT,
  rated_at INTEGER NOT NULL,
  approved_at INTEGER,
  issued_at INTEGER,
  settled_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (id, org_id),
  UNIQUE (org_id, kind, period_key, reissue)
);
CREATE INDEX billing_statements_org ON billing_statements(org_id, status, period_start_ms);
CREATE INDEX billing_statements_status ON billing_statements(status, created_at);

CREATE TABLE billing_statement_lines (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  statement_revision INTEGER NOT NULL CHECK (statement_revision >= 0),
  position INTEGER NOT NULL CHECK (position >= 0),
  kind TEXT NOT NULL,
  timing TEXT NOT NULL CHECK (timing IN ('advance','arrears')),
  plan_id TEXT,
  to_plan_id TEXT,
  addon_id TEXT,
  meter TEXT,
  size_id TEXT,
  quantity INTEGER,
  unit_minor INTEGER,
  amount_minor INTEGER NOT NULL,
  covers_start_ms INTEGER NOT NULL,
  covers_end_ms INTEGER NOT NULL CHECK (covers_end_ms >= covers_start_ms),
  source_kind TEXT CHECK (source_kind IS NULL OR source_kind IN ('credit','purchase','event_pass','statement')),
  source_id TEXT,
  source_revision INTEGER,
  FOREIGN KEY (statement_id, org_id) REFERENCES billing_statements(id, org_id),
  UNIQUE (statement_id, statement_revision, position)
);
CREATE INDEX billing_statement_lines_source ON billing_statement_lines(source_kind, source_id);

-- A purge scrubs a credit's free-text note (it is a money record the stub keeps). The row is otherwise fixed.
DROP TRIGGER billing_credits_fixed;
CREATE TRIGGER billing_credits_fixed BEFORE UPDATE ON billing_credits
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.currency IS NOT OLD.currency
  OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.reason IS NOT OLD.reason
  OR (NEW.note IS NOT OLD.note AND NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL)))
  OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.idempotency_key IS NOT OLD.idempotency_key OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_by_kind IS NOT OLD.created_by_kind OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS NOT OLD.revoked_at OR NEW.remaining_minor IS NOT OLD.remaining_minor))
BEGIN SELECT RAISE(ABORT, 'BILLING_CREDIT_FIXED'); END;
