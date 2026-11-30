-- Connection events in the webhook feed (X5). event_feed.pass_id and template_id become nullable and
-- connection_id is added, so a connection run, health change or dead op can be a feed row. Exactly one of
-- (pass_id and template_id) or connection_id is set. Connection events are Live only.
--
-- Rebuild, as 0114: D1 keeps foreign keys on, so dropping event_feed would cascade-delete its deliveries and
-- attempts. The closure is copied to _keep_*, dropped leaf first, recreated parent first and restored. seq keeps
-- its value (and the AUTOINCREMENT high-water mark), so every endpoint cursor, delivery and
-- connection_outbound.cursor stays valid. Indexes and triggers come back from their text in 0090, 0156, 0185.
-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_event_feed AS SELECT * FROM event_feed;
CREATE TABLE _keep_webhook_deliveries AS SELECT * FROM webhook_deliveries;
CREATE TABLE _keep_webhook_attempts AS SELECT * FROM webhook_attempts;
CREATE TABLE _keep_event_feed_seq AS SELECT seq FROM sqlite_sequence WHERE name = 'event_feed';
DROP TABLE webhook_attempts;
DROP TABLE webhook_deliveries;
DROP TABLE event_feed;
CREATE TABLE event_feed (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  pass_id TEXT REFERENCES passes (id) ON DELETE CASCADE,
  template_id TEXT,
  external_id TEXT,
  type TEXT NOT NULL,
  kind TEXT NOT NULL,
  device TEXT,
  device_count INTEGER,
  actor_type TEXT,
  data TEXT NOT NULL CHECK (json_valid(data)),
  at INTEGER NOT NULL,
  connection_id TEXT REFERENCES connections (id) ON DELETE CASCADE,
  CHECK ((pass_id IS NOT NULL AND template_id IS NOT NULL AND connection_id IS NULL)
    OR (pass_id IS NULL AND template_id IS NULL AND connection_id IS NOT NULL AND mode = 'live'))
);
CREATE UNIQUE INDEX event_feed_org ON event_feed (org_id, mode, seq);
CREATE INDEX event_feed_pass ON event_feed (pass_id);
CREATE INDEX event_feed_at ON event_feed (at);
CREATE INDEX event_feed_connection ON event_feed (connection_id) WHERE connection_id IS NOT NULL;
INSERT INTO event_feed (seq, event_id, org_id, mode, pass_id, template_id, external_id, type, kind, device,
    device_count, actor_type, data, at)
  SELECT seq, event_id, org_id, mode, pass_id, template_id, external_id, type, kind, device,
    device_count, actor_type, data, at FROM _keep_event_feed ORDER BY seq;
UPDATE sqlite_sequence SET seq = (SELECT seq FROM _keep_event_feed_seq)
  WHERE name = 'event_feed' AND seq < (SELECT seq FROM _keep_event_feed_seq);
INSERT INTO sqlite_sequence (name, seq) SELECT 'event_feed', seq FROM _keep_event_feed_seq
  WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'event_feed');

CREATE TABLE webhook_deliveries (
  endpoint_id TEXT NOT NULL,
  event_seq INTEGER NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_at INTEGER NOT NULL DEFAULT 0,
  last_status INTEGER,
  last_error TEXT,
  last_attempt_at INTEGER,
  finished_at INTEGER,
  replays INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (endpoint_id, event_seq),
  FOREIGN KEY (endpoint_id, org_id, mode) REFERENCES webhook_endpoints (id, org_id, mode) ON DELETE CASCADE,
  FOREIGN KEY (event_seq, org_id, mode) REFERENCES event_feed (seq, org_id, mode) ON DELETE CASCADE,
  CHECK ((state = 'pending') = (finished_at IS NULL))
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (endpoint_id, next_at, event_seq) WHERE state = 'pending';
CREATE INDEX webhook_deliveries_due_all ON webhook_deliveries (next_at) WHERE state = 'pending';
CREATE INDEX webhook_deliveries_endpoint_fk ON webhook_deliveries (endpoint_id, org_id, mode);
CREATE INDEX webhook_deliveries_event_fk ON webhook_deliveries (event_seq, org_id, mode);
CREATE INDEX webhook_deliveries_finished ON webhook_deliveries (finished_at) WHERE finished_at IS NOT NULL;
INSERT INTO webhook_deliveries (endpoint_id, event_seq, org_id, mode, state, attempts, next_at, last_status,
    last_error, last_attempt_at, finished_at, replays)
  SELECT endpoint_id, event_seq, org_id, mode, state, attempts, next_at, last_status, last_error,
    last_attempt_at, finished_at, replays FROM _keep_webhook_deliveries;

CREATE TABLE webhook_attempts (
  id TEXT PRIMARY KEY,
  endpoint_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  event_seq INTEGER,
  attempt INTEGER NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('event', 'retry', 'replay', 'test')),
  status INTEGER,
  error_code TEXT,
  duration_ms INTEGER NOT NULL,
  at INTEGER NOT NULL,
  sample_type TEXT,
  FOREIGN KEY (endpoint_id, org_id, mode) REFERENCES webhook_endpoints (id, org_id, mode) ON DELETE CASCADE,
  FOREIGN KEY (event_seq, org_id, mode) REFERENCES event_feed (seq, org_id, mode) ON DELETE CASCADE
);
CREATE INDEX webhook_attempts_delivery ON webhook_attempts (endpoint_id, event_seq, at DESC);
CREATE INDEX webhook_attempts_endpoint_fk ON webhook_attempts (endpoint_id, org_id, mode);
CREATE INDEX webhook_attempts_event_fk ON webhook_attempts (event_seq, org_id, mode);
CREATE INDEX webhook_attempts_at ON webhook_attempts (at);
INSERT INTO webhook_attempts (id, endpoint_id, org_id, mode, event_seq, attempt, trigger, status, error_code,
    duration_ms, at, sample_type)
  SELECT id, endpoint_id, org_id, mode, event_seq, attempt, trigger, status, error_code, duration_ms, at,
    sample_type FROM _keep_webhook_attempts;

CREATE TRIGGER event_feed_tenant BEFORE INSERT ON event_feed
WHEN NOT (
  (NEW.pass_id IS NOT NULL AND EXISTS (SELECT 1 FROM passes WHERE id = NEW.pass_id AND org_id = NEW.org_id AND mode = NEW.mode))
  OR (NEW.connection_id IS NOT NULL AND EXISTS (SELECT 1 FROM connections WHERE id = NEW.connection_id AND org_id = NEW.org_id))
)
BEGIN SELECT RAISE(ABORT, 'event feed tenant'); END;
CREATE TRIGGER event_feed_no_update BEFORE UPDATE ON event_feed
BEGIN SELECT RAISE(ABORT, 'append-only event feed'); END;
CREATE TRIGGER webhook_deliveries_key BEFORE UPDATE ON webhook_deliveries
WHEN NEW.endpoint_id IS NOT OLD.endpoint_id OR NEW.event_seq IS NOT OLD.event_seq
  OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
BEGIN SELECT RAISE(ABORT, 'immutable webhook delivery key'); END;
CREATE TRIGGER webhook_attempts_key BEFORE UPDATE ON webhook_attempts
WHEN NEW.id IS NOT OLD.id OR NEW.endpoint_id IS NOT OLD.endpoint_id OR NEW.event_seq IS NOT OLD.event_seq
  OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
BEGIN SELECT RAISE(ABORT, 'immutable webhook attempt key'); END;
CREATE TRIGGER event_feed_developer_no_live BEFORE INSERT ON event_feed
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER webhook_deliveries_developer_no_live BEFORE INSERT ON webhook_deliveries
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER webhook_attempts_developer_no_live BEFORE INSERT ON webhook_attempts
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

DROP TABLE _keep_webhook_attempts;
DROP TABLE _keep_webhook_deliveries;
DROP TABLE _keep_event_feed;
DROP TABLE _keep_event_feed_seq;
-- rebuild:end

-- Fan-out of a connection feed row (a pass row fans out in pass_events_feed). Connection events ignore
-- the endpoint's template filter: an endpoint limited to templates gets pass events only.
CREATE TRIGGER event_feed_connection_fanout AFTER INSERT ON event_feed
WHEN NEW.connection_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO webhook_deliveries (endpoint_id, event_seq, org_id, mode)
  SELECT e.id, NEW.seq, NEW.org_id, NEW.mode
  FROM webhook_endpoints e
  WHERE e.org_id = NEW.org_id AND e.mode = NEW.mode
    AND e.status IN ('active', 'paused')
    AND e.template_ids IS NULL
    AND EXISTS (SELECT 1 FROM json_each(e.event_types) t WHERE t.value = NEW.type);
END;

-- Emitters: the event row is written by the trigger, so it commits with its source row and not without it.
-- Each mirrors pass_events_feed: no row for a paused org, a developer org or with the feed switched off.
-- Only allowlisted columns reach `data`: never error_detail, op fields or holder data.
CREATE TRIGGER connection_runs_feed AFTER UPDATE OF outcome ON connection_runs
WHEN OLD.outcome = 'running' AND NEW.outcome = 'error' AND NEW.trigger <> 'test'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, connection_id, type, kind, actor_type, data, at)
  SELECT 'cev-run-' || NEW.id, c.org_id, 'live', c.id, 'connection.run_failed', 'connection.run_failed', NULL,
    json_object('runId', NEW.id, 'trigger', NEW.trigger, 'errorCode', NEW.error_code,
      'httpStatus', NEW.http_status, 'recordsFailed', NEW.records_failed,
      'opsFailed', NEW.ops_failed, 'opsDead', NEW.ops_dead),
    COALESCE(NEW.finished_at, NEW.started_at)
  FROM connections c JOIN orgs o ON o.id = c.org_id AND o.status = 'active' AND o.kind <> 'developer'
  WHERE c.id = NEW.connection_id;
END;

-- A health change has no row id to derive an event id from (the other two triggers use their row's id), so this one
-- draws 96 random bits. INSERT OR IGNORE keeps a collision harmless; a feed event id is opaque and never ordered.
CREATE TRIGGER connections_health_feed AFTER UPDATE OF health ON connections
WHEN NEW.health IS NOT OLD.health
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, connection_id, type, kind, actor_type, data, at)
  SELECT 'cev-' || lower(hex(randomblob(12))), NEW.org_id, 'live', NEW.id, 'connection.health_changed',
    'connection.health_changed', NULL,
    json_object('from', OLD.health, 'to', NEW.health, 'errorCode', NEW.last_error_code), NEW.updated_at
  FROM orgs o WHERE o.id = NEW.org_id AND o.status = 'active' AND o.kind <> 'developer';
END;

CREATE TRIGGER connection_ops_feed AFTER UPDATE OF state ON connection_ops
WHEN NEW.state = 'dead' AND OLD.state <> 'dead'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, connection_id, type, kind, actor_type, data, at)
  SELECT 'cev-op-' || NEW.id, NEW.org_id, 'live', NEW.connection_id, 'connection.op_failed',
    'connection.op_failed', NULL,
    json_object('opId', NEW.id, 'object', NEW.object, 'kind', NEW.kind, 'attempts', NEW.attempts,
      'code', NEW.last_error_code, 'passId', (SELECT p.id FROM passes p WHERE p.id = NEW.pass_id AND p.mode = 'live')), NEW.updated_at
  FROM orgs o WHERE o.id = NEW.org_id AND o.status = 'active' AND o.kind <> 'developer';
END;
