-- Pass assistant storage and ledger. `ai_runs` is the domain table behind the `ai_credits` usage meter:
-- the trigger below writes `usage_daily` when a run closes with credits charged. 1 credit = 10,000
-- micro-USD of list-price model cost. `cost_micros` is real spend and always counts against the platform
-- budget; `credits_charged` is what the org pays.

CREATE TABLE ai_threads (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('new', 'template', 'pass')),
  target_id TEXT,
  result_template_id TEXT,
  title TEXT,
  created_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  purged_at INTEGER
) WITHOUT ROWID;
CREATE INDEX ai_threads_org ON ai_threads (org_id, last_activity_at);

CREATE TABLE ai_runs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('create', 'modify')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'proposal', 'question', 'cancelled',
    'capped', 'refused', 'upstream_error', 'failed', 'killed', 'crashed')),
  principal TEXT,
  idempotency_key TEXT,
  operation_id TEXT,
  model TEXT,
  prefix_hash TEXT,
  reserved_credits INTEGER NOT NULL CHECK (reserved_credits > 0),
  credits_charged INTEGER NOT NULL DEFAULT 0 CHECK (credits_charged >= 0),
  cost_micros INTEGER NOT NULL DEFAULT 0 CHECK (cost_micros >= 0),
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  turns INTEGER NOT NULL DEFAULT 0,
  free_bucket INTEGER NOT NULL DEFAULT 0 CHECK (free_bucket IN (0, 1)),
  platform_month TEXT NOT NULL CHECK (platform_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  outcome TEXT,
  stop_reason TEXT,
  draft TEXT,
  proposal TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX ai_runs_org ON ai_runs (org_id, started_at);
CREATE INDEX ai_runs_thread ON ai_runs (thread_id, started_at);
CREATE INDEX ai_runs_month ON ai_runs (platform_month, free_bucket);
-- One open run per org. A higher `ai.orgConcurrency` replaces this index with a count check.
CREATE UNIQUE INDEX ai_runs_one_open ON ai_runs (org_id) WHERE status IN ('queued', 'running');

CREATE TABLE ai_run_turns (
  run_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  turn INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL CHECK (state IN ('calling', 'ok', 'error', 'crashed')),
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  -- A crashed turn holds the call's worst case here: unknown usage is charged to the platform only.
  cost_micros INTEGER NOT NULL DEFAULT 0 CHECK (cost_micros >= 0),
  stop_reason TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  PRIMARY KEY (run_id, turn, attempt)
) WITHOUT ROWID;
CREATE INDEX ai_run_turns_org ON ai_run_turns (org_id, run_id);

CREATE TABLE ai_run_messages (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE UNIQUE INDEX ai_run_messages_seq ON ai_run_messages (run_id, seq);
CREATE INDEX ai_run_messages_thread ON ai_run_messages (thread_id, created_at);

-- A threshold alert fires once per platform month.
CREATE TABLE ai_budget_alerts (
  platform_month TEXT NOT NULL CHECK (platform_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  threshold INTEGER NOT NULL CHECK (threshold IN (50, 80, 95, 100)),
  fired_at INTEGER NOT NULL,
  PRIMARY KEY (platform_month, threshold)
) WITHOUT ROWID;

-- A closed run never reopens, so its usage is written once.
CREATE TRIGGER ai_runs_stay_closed BEFORE UPDATE OF status ON ai_runs
WHEN OLD.status NOT IN ('queued', 'running') AND NEW.status IN ('queued', 'running')
BEGIN SELECT RAISE(ABORT, 'a closed assistant run stays closed'); END;

-- Open -> closed with credits charged counts on the local day the run started (UTC date when the bounds
-- do not exist yet), as the other usage triggers do.
CREATE TRIGGER ai_runs_usage AFTER UPDATE OF status ON ai_runs
WHEN OLD.status IN ('queued', 'running') AND NEW.status NOT IN ('queued', 'running')
  AND NEW.credits_charged > 0
BEGIN
  INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
  SELECT NEW.org_id, 'ai_credits',
    COALESCE(d.local_day, strftime('%Y-%m-%d', NEW.started_at / 1000, 'unixepoch')), NEW.credits_charged,
    d.local_day IS NULL
  FROM (SELECT 1) LEFT JOIN usage_day_bounds d
    ON d.org_id = NEW.org_id AND d.start_ms <= NEW.started_at AND d.end_ms > NEW.started_at
  WHERE true
  ON CONFLICT (org_id, meter, local_day) DO UPDATE
    SET quantity = quantity + excluded.quantity, utc_fallback = MAX(utc_fallback, excluded.utc_fallback);
END;
