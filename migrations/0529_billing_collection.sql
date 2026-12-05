-- Billing collection (S2b): the ledger of credit reservations, the finalized invoice of a statement, payments and
-- refunds, and the log of every action on a statement. All four are money records: a purge keeps them for 7 years
-- (only the free text goes) and nothing here is deleted but by the money-retention job.

-- 1. Credit applications: what each statement revision holds of each credit. S1's compare-and-set on
-- `billing_credits.remaining_minor` stays the only writer of the balance; a row is written beside it at rating, so
-- remaining = amount - sum(applied) holds for every unrevoked credit.
CREATE TABLE billing_credit_applications (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  credit_id TEXT NOT NULL,
  statement_id TEXT NOT NULL,
  statement_revision INTEGER NOT NULL CHECK (statement_revision >= 0),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  state TEXT NOT NULL DEFAULT 'applied' CHECK (state IN ('applied','reversed')),
  applied_at INTEGER NOT NULL,
  reversed_at INTEGER,
  reversed_by TEXT CHECK (reversed_by IS NULL OR reversed_by IN ('rerate','void')),
  CHECK ((state = 'reversed') = (reversed_at IS NOT NULL AND reversed_by IS NOT NULL)),
  UNIQUE (credit_id, statement_id, statement_revision),
  FOREIGN KEY (credit_id, org_id) REFERENCES billing_credits (id, org_id),
  FOREIGN KEY (statement_id, org_id) REFERENCES billing_statements (id, org_id)
);
CREATE INDEX billing_credit_applications_org ON billing_credit_applications (org_id);
CREATE INDEX billing_credit_applications_credit ON billing_credit_applications (credit_id, org_id);
CREATE INDEX billing_credit_applications_statement ON billing_credit_applications (statement_id, org_id, statement_revision);

-- Reservations S1 made before this migration (deterministic ids; prod has none, dev and test databases may).
INSERT INTO billing_credit_applications (id, org_id, credit_id, statement_id, statement_revision, amount_minor, applied_at)
SELECT 'app_' || MIN(l.id), l.org_id, l.source_id, l.statement_id, l.statement_revision, -SUM(l.amount_minor), s.rated_at
FROM billing_statement_lines l JOIN billing_statements s ON s.id = l.statement_id AND s.revision = l.statement_revision
WHERE l.kind = 'credit' AND l.source_kind = 'credit' AND l.amount_minor < 0 AND s.status <> 'void'
GROUP BY l.org_id, l.source_id, l.statement_id, l.statement_revision, s.rated_at;

CREATE TRIGGER billing_credit_applications_new BEFORE INSERT ON billing_credit_applications
WHEN NOT EXISTS (SELECT 1 FROM billing_statements s WHERE s.id = NEW.statement_id AND s.org_id = NEW.org_id
                   AND s.status = 'rated' AND s.revision = NEW.statement_revision)
  OR EXISTS (SELECT 1 FROM billing_credits c WHERE c.id = NEW.credit_id AND c.revoked_at IS NOT NULL)
  OR NEW.state <> 'applied'
BEGIN SELECT RAISE(ABORT, 'BILLING_APPLICATION_FIXED'); END;

-- A row only ever goes applied -> reversed: by a re-rate (the statement has moved past the revision) or a void.
CREATE TRIGGER billing_credit_applications_fixed BEFORE UPDATE ON billing_credit_applications
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.credit_id IS NOT OLD.credit_id
  OR NEW.statement_id IS NOT OLD.statement_id OR NEW.statement_revision IS NOT OLD.statement_revision
  OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.applied_at IS NOT OLD.applied_at
  OR OLD.state = 'reversed' OR NEW.state <> 'reversed'
  OR (NEW.reversed_by = 'rerate' AND NOT EXISTS (SELECT 1 FROM billing_statements s
        WHERE s.id = OLD.statement_id AND s.status = 'rated' AND s.revision > OLD.statement_revision))
  OR (NEW.reversed_by = 'void' AND NOT EXISTS (SELECT 1 FROM billing_statements s
        WHERE s.id = OLD.statement_id AND s.status = 'void'))
BEGIN SELECT RAISE(ABORT, 'BILLING_APPLICATION_FIXED'); END;

CREATE TRIGGER billing_credit_applications_kept BEFORE DELETE ON billing_credit_applications
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'BILLING_APPLICATION_FIXED'); END;

-- 2. Invoices: the finalized invoice of a statement, whatever the provider. S6's due clock and S5's list read it.
CREATE TABLE billing_invoices (
  statement_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  provider TEXT NOT NULL,
  remote_invoice_id TEXT NOT NULL CHECK (length(remote_invoice_id) BETWEEN 1 AND 255),
  number TEXT NOT NULL CHECK (length(number) BETWEEN 1 AND 100),
  due_on TEXT NOT NULL CHECK (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  due_at INTEGER NOT NULL,
  total_minor INTEGER NOT NULL CHECK (total_minor > 0),
  finalized_at INTEGER NOT NULL,
  inbound_event_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  UNIQUE (provider, number),
  UNIQUE (provider, remote_invoice_id),
  FOREIGN KEY (statement_id, org_id) REFERENCES billing_statements (id, org_id)
);
CREATE INDEX billing_invoices_org ON billing_invoices (org_id, due_at);
CREATE INDEX billing_invoices_statement ON billing_invoices (statement_id, org_id);

CREATE TRIGGER billing_invoices_fixed BEFORE UPDATE ON billing_invoices
BEGIN SELECT RAISE(ABORT, 'BILLING_INVOICE_FIXED'); END;

CREATE TRIGGER billing_invoices_kept BEFORE DELETE ON billing_invoices
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'BILLING_INVOICE_FIXED'); END;

-- 3. Payments, refunds, failed attempts and write-offs. Full payment only: one payment per statement.
CREATE TABLE billing_payments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  statement_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('payment','refund','failure','write_off')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  provider TEXT NOT NULL,
  remote_id TEXT CHECK (remote_id IS NULL OR length(remote_id) BETWEEN 1 AND 255),
  refunds_payment_id TEXT,
  occurred_on TEXT NOT NULL CHECK (occurred_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  occurred_at INTEGER NOT NULL,
  reason TEXT,
  reference TEXT CHECK (reference IS NULL OR length(reference) BETWEEN 1 AND 64),
  inbound_event_id TEXT NOT NULL UNIQUE,
  recorded_at INTEGER NOT NULL,
  CHECK ((kind = 'refund') = (refunds_payment_id IS NOT NULL)),
  CHECK (kind = 'failure' OR amount_minor > 0),
  CHECK (kind NOT IN ('payment','refund') OR remote_id IS NOT NULL),
  UNIQUE (id, org_id),
  UNIQUE (provider, kind, remote_id),
  FOREIGN KEY (statement_id, org_id) REFERENCES billing_statements (id, org_id),
  FOREIGN KEY (refunds_payment_id, org_id) REFERENCES billing_payments (id, org_id)
);
CREATE UNIQUE INDEX billing_payments_one_payment ON billing_payments (statement_id) WHERE kind = 'payment';
CREATE UNIQUE INDEX billing_payments_one_write_off ON billing_payments (statement_id) WHERE kind = 'write_off';
CREATE INDEX billing_payments_org ON billing_payments (org_id);
CREATE INDEX billing_payments_statement ON billing_payments (statement_id, org_id, kind);
CREATE INDEX billing_payments_refunds ON billing_payments (refunds_payment_id, org_id);

CREATE TRIGGER billing_payments_refund_bound BEFORE INSERT ON billing_payments
WHEN NEW.kind = 'refund' AND NOT EXISTS (
  SELECT 1 FROM billing_payments p WHERE p.id = NEW.refunds_payment_id AND p.kind = 'payment'
    AND p.statement_id = NEW.statement_id
    AND p.amount_minor >= NEW.amount_minor + COALESCE((SELECT SUM(r.amount_minor) FROM billing_payments r
          WHERE r.refunds_payment_id = p.id), 0))
BEGIN SELECT RAISE(ABORT, 'BILLING_REFUND_EXCEEDS'); END;

-- A row is fixed. A purge clears the admin's free-text reference.
CREATE TRIGGER billing_payments_fixed BEFORE UPDATE ON billing_payments
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.statement_id IS NOT OLD.statement_id
  OR NEW.kind IS NOT OLD.kind OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.currency IS NOT OLD.currency
  OR NEW.provider IS NOT OLD.provider OR NEW.remote_id IS NOT OLD.remote_id
  OR NEW.refunds_payment_id IS NOT OLD.refunds_payment_id OR NEW.occurred_on IS NOT OLD.occurred_on
  OR NEW.occurred_at IS NOT OLD.occurred_at OR NEW.reason IS NOT OLD.reason
  OR NEW.inbound_event_id IS NOT OLD.inbound_event_id OR NEW.recorded_at IS NOT OLD.recorded_at
  OR (NEW.reference IS NOT OLD.reference AND (NEW.reference IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))))
BEGIN SELECT RAISE(ABORT, 'BILLING_PAYMENT_FIXED'); END;

CREATE TRIGGER billing_payments_kept BEFORE DELETE ON billing_payments
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'BILLING_PAYMENT_FIXED'); END;

-- 4. The action log: one row per action and applied effect, keyed by the fact it records. It is the statement's
-- timeline, and the effect gate: only the first application of a fact writes its row.
CREATE TABLE billing_statement_actions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  statement_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('approve','rerate','issue','void','reissue','invoiced',
    'paid','payment_failed','written_off','refunded','remote_voided')),
  fact_key TEXT NOT NULL CHECK (length(fact_key) BETWEEN 1 AND 255),
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  from_revision INTEGER NOT NULL,
  to_revision INTEGER NOT NULL CHECK (to_revision >= from_revision),
  total_minor INTEGER NOT NULL,
  amount_minor INTEGER,
  reason TEXT,
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  source TEXT NOT NULL CHECK (source IN ('admin','webhook','poll','system')),
  actor_kind TEXT CHECK (actor_kind IS NULL OR actor_kind IN ('user','api_key')),
  actor_id TEXT,
  inbound_event_id TEXT UNIQUE,
  related_id TEXT,
  created_at INTEGER NOT NULL,
  CHECK ((source = 'admin') = (actor_kind IS NOT NULL AND actor_id IS NOT NULL)),
  CHECK (source IN ('admin','system') OR inbound_event_id IS NOT NULL),
  UNIQUE (statement_id, fact_key),
  FOREIGN KEY (statement_id, org_id) REFERENCES billing_statements (id, org_id)
);
CREATE INDEX billing_statement_actions_org ON billing_statement_actions (org_id);
CREATE INDEX billing_statement_actions_statement ON billing_statement_actions (statement_id, org_id, created_at);

-- A row is fixed. A purge clears the free-text note.
CREATE TRIGGER billing_statement_actions_fixed BEFORE UPDATE ON billing_statement_actions
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.statement_id IS NOT OLD.statement_id
  OR NEW.action IS NOT OLD.action OR NEW.fact_key IS NOT OLD.fact_key
  OR NEW.from_status IS NOT OLD.from_status OR NEW.to_status IS NOT OLD.to_status
  OR NEW.from_revision IS NOT OLD.from_revision OR NEW.to_revision IS NOT OLD.to_revision
  OR NEW.total_minor IS NOT OLD.total_minor OR NEW.amount_minor IS NOT OLD.amount_minor
  OR NEW.reason IS NOT OLD.reason OR NEW.source IS NOT OLD.source
  OR NEW.actor_kind IS NOT OLD.actor_kind OR NEW.actor_id IS NOT OLD.actor_id
  OR NEW.inbound_event_id IS NOT OLD.inbound_event_id OR NEW.related_id IS NOT OLD.related_id
  OR NEW.created_at IS NOT OLD.created_at
  OR (NEW.note IS NOT OLD.note AND (NEW.note IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))))
BEGIN SELECT RAISE(ABORT, 'BILLING_ACTION_FIXED'); END;

CREATE TRIGGER billing_statement_actions_kept BEFORE DELETE ON billing_statement_actions
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'BILLING_ACTION_FIXED'); END;
