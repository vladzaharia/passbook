-- Billing provider port (S2a): per-org provider and currency, credits, the provider ref mirror, the outbox and the
-- inbound event log. `billing_credit_applications` arrives with S2b, after `billing_statements`.

ALTER TABLE billing_accounts ADD COLUMN provider TEXT NOT NULL DEFAULT 'manual'
  CHECK (length(provider) BETWEEN 2 AND 32 AND provider NOT GLOB '*[^a-z0-9-]*');
ALTER TABLE billing_accounts ADD COLUMN currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency = 'usd');

CREATE TABLE billing_credits (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 10000000),
  remaining_minor INTEGER NOT NULL CHECK (remaining_minor BETWEEN 0 AND amount_minor),
  reason TEXT NOT NULL CHECK (reason IN ('goodwill','service','migration','promotion','correction','other')),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 500),
  expires_at INTEGER CHECK (expires_at IS NULL OR expires_at > created_at),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 255),
  created_by_kind TEXT NOT NULL CHECK (created_by_kind IN ('user','api_key')),
  created_by TEXT NOT NULL,
  revoked_at INTEGER,
  revoked_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
  CHECK (revoked_at IS NULL OR remaining_minor = 0),
  UNIQUE (id, org_id),
  UNIQUE (org_id, idempotency_key)
);
CREATE INDEX billing_credits_org ON billing_credits (org_id, created_at, id);
CREATE INDEX billing_credits_open ON billing_credits (org_id, created_at, id) WHERE remaining_minor > 0;

CREATE TRIGGER billing_credits_fixed BEFORE UPDATE ON billing_credits
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.currency IS NOT OLD.currency
  OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.reason IS NOT OLD.reason
  OR NEW.note IS NOT OLD.note OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.idempotency_key IS NOT OLD.idempotency_key OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_by_kind IS NOT OLD.created_by_kind OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS NOT OLD.revoked_at OR NEW.remaining_minor IS NOT OLD.remaining_minor))
BEGIN SELECT RAISE(ABORT, 'BILLING_CREDIT_FIXED'); END;
CREATE TABLE billing_provider_refs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  entity TEXT NOT NULL CHECK (entity IN ('customer','invoice','payment')),
  local_id TEXT NOT NULL,           -- customer: org id; invoice: statement id; payment: billing_payments id (S2b)
  remote_id TEXT NOT NULL CHECK (length(remote_id) BETWEEN 1 AND 255),
  remote_status TEXT,               -- mirror; invoice: RemoteInvoiceStatus
  status_rank INTEGER NOT NULL DEFAULT 0 CHECK (status_rank >= 0),
  synced_revision INTEGER NOT NULL DEFAULT 0 CHECK (synced_revision >= 0),
  last_event_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider, entity, remote_id),
  UNIQUE (provider, entity, local_id)
);
CREATE INDEX billing_provider_refs_org ON billing_provider_refs (org_id, entity);

CREATE TRIGGER billing_provider_refs_forward BEFORE UPDATE ON billing_provider_refs
WHEN NEW.org_id IS NOT OLD.org_id OR NEW.provider IS NOT OLD.provider OR NEW.entity IS NOT OLD.entity
  OR NEW.local_id IS NOT OLD.local_id OR NEW.remote_id IS NOT OLD.remote_id
  OR NEW.status_rank < OLD.status_rank OR NEW.synced_revision < OLD.synced_revision
  OR (OLD.entity = 'invoice' AND OLD.status_rank > 0 AND NEW.status_rank = OLD.status_rank
      AND NEW.remote_status IS NOT OLD.remote_status)
BEGIN SELECT RAISE(ABORT, 'BILLING_REF_BACKWARD'); END;
CREATE TABLE billing_outbox (
  id TEXT PRIMARY KEY,                -- order within a subject is (created_at, id)
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('customer.sync','customer.close','statement.submit','invoice.finalize','invoice.void')),
  subject_id TEXT NOT NULL,           -- org id (customer.*) or statement id
  subject_revision INTEGER NOT NULL CHECK (subject_revision >= 0),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','done','dead','superseded')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 12),
  next_at INTEGER NOT NULL,
  lease_until INTEGER,
  lease_token TEXT,
  last_error_code TEXT,
  remote_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((state = 'leased') = (lease_until IS NOT NULL AND lease_token IS NOT NULL)),
  CHECK ((state IN ('done','dead','superseded')) = (finished_at IS NOT NULL)),
  CHECK (state != 'dead' OR last_error_code IS NOT NULL),
  UNIQUE (provider, idempotency_key)
);
CREATE INDEX billing_outbox_due ON billing_outbox (next_at) WHERE state IN ('pending','leased');
CREATE INDEX billing_outbox_subject ON billing_outbox (org_id, subject_id, created_at, id);

CREATE TRIGGER billing_outbox_forward BEFORE UPDATE ON billing_outbox
WHEN OLD.state IN ('done','dead','superseded')
  OR NEW.attempts < OLD.attempts
  OR NEW.org_id IS NOT OLD.org_id OR NEW.op IS NOT OLD.op OR NEW.subject_id IS NOT OLD.subject_id
  OR NEW.subject_revision IS NOT OLD.subject_revision OR NEW.idempotency_key IS NOT OLD.idempotency_key
BEGIN SELECT RAISE(ABORT, 'BILLING_OUTBOX_FINISHED'); END;
CREATE TABLE billing_inbound_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('webhook','admin','poll')),
  remote_event_id TEXT NOT NULL CHECK (length(remote_event_id) BETWEEN 1 AND 200),
  type TEXT NOT NULL CHECK (type IN ('invoice.finalized','invoice.paid','invoice.payment_failed',
    'invoice.uncollectible','invoice.voided','payment.refunded','customer.deleted')),
  org_id TEXT REFERENCES orgs(id) ON DELETE CASCADE,   -- null until the customer ref resolves
  remote_customer_id TEXT NOT NULL,
  remote_object_id TEXT,                               -- invoice or payment id
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  event TEXT NOT NULL CHECK (json_valid(event) AND length(event) <= 4096),  -- the normalized event; no PII
  state TEXT NOT NULL DEFAULT 'received' CHECK (state IN
    ('received','applying','applied','stale','unmatched','conflict','dead')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
  lease_until INTEGER,
  lease_token TEXT,
  outcome_code TEXT,
  actor_kind TEXT CHECK (actor_kind IS NULL OR actor_kind IN ('user','api_key')),
  actor_id TEXT,
  finished_at INTEGER,
  CHECK ((source = 'admin') = (actor_id IS NOT NULL AND actor_kind IS NOT NULL)),
  CHECK ((state = 'applying') = (lease_until IS NOT NULL AND lease_token IS NOT NULL)),
  CHECK ((state IN ('applied','stale','unmatched','conflict','dead')) = (finished_at IS NOT NULL)),
  UNIQUE (provider, remote_event_id)
);
CREATE INDEX billing_inbound_events_org ON billing_inbound_events (org_id, received_at);
CREATE INDEX billing_inbound_events_due ON billing_inbound_events (received_at) WHERE state IN ('received','applying');
CREATE INDEX billing_inbound_events_object ON billing_inbound_events (provider, remote_object_id, occurred_at);

CREATE TRIGGER billing_inbound_events_fixed BEFORE UPDATE ON billing_inbound_events
WHEN OLD.state IN ('applied','stale','unmatched','conflict','dead')
  OR NEW.provider IS NOT OLD.provider OR NEW.remote_event_id IS NOT OLD.remote_event_id
  OR NEW.type IS NOT OLD.type OR NEW.event IS NOT OLD.event OR NEW.source IS NOT OLD.source
  OR NEW.occurred_at IS NOT OLD.occurred_at OR NEW.received_at IS NOT OLD.received_at
  OR (OLD.org_id IS NOT NULL AND NEW.org_id IS NOT OLD.org_id)
  OR NEW.attempts < OLD.attempts
BEGIN SELECT RAISE(ABORT, 'BILLING_INBOUND_FIXED'); END;
