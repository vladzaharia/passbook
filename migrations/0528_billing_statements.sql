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
  replaces_id TEXT,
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
  FOREIGN KEY (replaces_id, org_id) REFERENCES billing_statements(id, org_id),
  CHECK ((reissue = 0 AND replaces_id IS NULL) OR (reissue > 0 AND (replaces_id IS NOT NULL OR kind = 'final'))),
  UNIQUE (id, org_id),
  UNIQUE (org_id, kind, period_key, reissue)
);
CREATE INDEX billing_statements_org ON billing_statements(org_id, status, period_start_ms);
CREATE INDEX billing_statements_status ON billing_statements(status, created_at);
CREATE INDEX billing_statements_replaces ON billing_statements(replaces_id, org_id);

CREATE TABLE billing_statement_lines (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  statement_revision INTEGER NOT NULL CHECK (statement_revision >= 0),
  position INTEGER NOT NULL CHECK (position >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('plan','addon','extra','proration','auto_up','addon_included','addon_mapped','over_cap','event_pass','event_pass_extra','credit','credit_carry','adjustment')),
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
CREATE INDEX billing_statement_lines_org ON billing_statement_lines(org_id, statement_id);
CREATE INDEX billing_statement_lines_statement ON billing_statement_lines(statement_id, org_id);

-- Immutability. A statement is rated until it is approved: only then may its figures change, and each change bumps
-- `revision` (a re-rate replaces the lines of the old revision). From `approved` on the figures, the hash and the
-- lines never change; a correction is a new row (`reissue` and `replaces_id`). Identity, bounds, zone and currency
-- never change. Status only moves forward: rated, approved, issued, uncollectible, then paid or void (both final).
-- Timestamps are set once. `note` is free text: it may change until the statement is issued, and a purge scrubs it.
-- Rows are deleted only by a purge. Lines are never updated; one is inserted only for the statement's current
-- revision while it is rated, and deleted only once a re-rate has moved past its revision (or in a purge).
CREATE TRIGGER billing_statements_fixed BEFORE UPDATE ON billing_statements
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.kind IS NOT OLD.kind
  OR NEW.period_key IS NOT OLD.period_key OR NEW.reissue IS NOT OLD.reissue OR NEW.replaces_id IS NOT OLD.replaces_id
  OR NEW.period_start_ms IS NOT OLD.period_start_ms OR NEW.period_end_ms IS NOT OLD.period_end_ms
  OR NEW.time_zone IS NOT OLD.time_zone OR NEW.zone_fallback IS NOT OLD.zone_fallback
  OR NEW.currency IS NOT OLD.currency OR NEW.created_at IS NOT OLD.created_at
  OR NEW.revision < OLD.revision
  OR (NEW.status IS NOT OLD.status AND
    (CASE NEW.status WHEN 'rated' THEN 0 WHEN 'approved' THEN 1 WHEN 'issued' THEN 2 WHEN 'uncollectible' THEN 3 ELSE 4 END)
    <= (CASE OLD.status WHEN 'rated' THEN 0 WHEN 'approved' THEN 1 WHEN 'issued' THEN 2 WHEN 'uncollectible' THEN 3 ELSE 4 END))
  OR ((NEW.catalog_version IS NOT OLD.catalog_version OR NEW.subtotal_minor IS NOT OLD.subtotal_minor
      OR NEW.credits_minor IS NOT OLD.credits_minor OR NEW.total_minor IS NOT OLD.total_minor
      OR NEW.rating_input_hash IS NOT OLD.rating_input_hash OR NEW.rater_version IS NOT OLD.rater_version
      OR NEW.evidence_json IS NOT OLD.evidence_json OR NEW.rated_at IS NOT OLD.rated_at)
    AND (OLD.status <> 'rated' OR NEW.revision <= OLD.revision))
  OR (OLD.approved_at IS NOT NULL AND NEW.approved_at IS NOT OLD.approved_at)
  OR (OLD.issued_at IS NOT NULL AND NEW.issued_at IS NOT OLD.issued_at)
  OR (OLD.settled_at IS NOT NULL AND NEW.settled_at IS NOT OLD.settled_at)
  OR (NEW.note IS NOT OLD.note AND OLD.status NOT IN ('rated','approved')
    AND NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL)))
BEGIN SELECT RAISE(ABORT, 'BILLING_STATEMENT_FIXED'); END;

CREATE TRIGGER billing_statements_kept BEFORE DELETE ON billing_statements
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'BILLING_STATEMENT_FIXED'); END;

-- D4: a final M and a period M are never both live. A reissue may name the statement it replaces. Finals of one
-- month may stack (a close, a reopen, a close): each bills from where the last ended, and the unique key keeps them apart.
CREATE TRIGGER billing_statements_one_per_period BEFORE INSERT ON billing_statements
WHEN NEW.kind IN ('period','final') AND NEW.status <> 'void' AND EXISTS (
  SELECT 1 FROM billing_statements o WHERE o.org_id = NEW.org_id AND o.period_key = NEW.period_key
    AND o.kind IN ('period','final') AND o.status <> 'void' AND NOT (o.kind = NEW.kind AND (o.reissue = NEW.reissue OR NEW.kind = 'final'))
    AND o.id IS NOT NEW.replaces_id)
BEGIN SELECT RAISE(ABORT, 'BILLING_PERIOD_STATEMENT_TAKEN'); END;

CREATE TRIGGER billing_statement_lines_new BEFORE INSERT ON billing_statement_lines
WHEN EXISTS (SELECT 1 FROM billing_statements s WHERE s.id = NEW.statement_id
  AND NOT (s.status = 'rated' AND s.revision = NEW.statement_revision))
BEGIN SELECT RAISE(ABORT, 'BILLING_STATEMENT_FIXED'); END;

CREATE TRIGGER billing_statement_lines_fixed BEFORE UPDATE ON billing_statement_lines
BEGIN SELECT RAISE(ABORT, 'BILLING_STATEMENT_FIXED'); END;

CREATE TRIGGER billing_statement_lines_kept BEFORE DELETE ON billing_statement_lines
WHEN NOT EXISTS (SELECT 1 FROM billing_statements s WHERE s.id = OLD.statement_id AND s.status = 'rated' AND s.revision > OLD.statement_revision)
  AND NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'BILLING_STATEMENT_FIXED'); END;

-- A purge scrubs a credit's free-text note (it is a money record the stub keeps). The row is otherwise fixed.
DROP TRIGGER billing_credits_fixed;
CREATE TRIGGER billing_credits_fixed BEFORE UPDATE ON billing_credits
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.currency IS NOT OLD.currency
  OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.reason IS NOT OLD.reason
  OR (NEW.note IS NOT OLD.note AND NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL)))
  OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.idempotency_key IS NOT OLD.idempotency_key OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_by_kind IS NOT OLD.created_by_kind OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS NOT OLD.revoked_at OR NEW.revoked_by IS NOT OLD.revoked_by OR NEW.remaining_minor IS NOT OLD.remaining_minor))
  OR ((NEW.revoked_at IS NOT OLD.revoked_at OR NEW.revoked_by IS NOT OLD.revoked_by) AND NEW.remaining_minor IS NOT OLD.remaining_minor)
BEGIN SELECT RAISE(ABORT, 'BILLING_CREDIT_FIXED'); END;
