-- Help and scanner events in the webhook feed (SD3b, staff-device-architecture.md §10.3). event_feed gains
-- help_request_id and scanner_id, so a help request or a kiosk pause can be a feed row with no pass. Exactly one
-- of pass (with template), connection, help request or scanner is set. Rebuilt as 0267, which carries the method.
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
  help_request_id TEXT,
  scanner_id TEXT,
  CHECK ((pass_id IS NOT NULL AND template_id IS NOT NULL AND connection_id IS NULL AND help_request_id IS NULL AND scanner_id IS NULL)
    OR (pass_id IS NULL AND template_id IS NULL AND connection_id IS NOT NULL AND mode = 'live' AND help_request_id IS NULL AND scanner_id IS NULL)
    OR (pass_id IS NULL AND template_id IS NULL AND connection_id IS NULL AND help_request_id IS NOT NULL AND scanner_id IS NULL)
    OR (pass_id IS NULL AND template_id IS NULL AND connection_id IS NULL AND help_request_id IS NULL AND scanner_id IS NOT NULL))
);
CREATE UNIQUE INDEX event_feed_org ON event_feed (org_id, mode, seq);
CREATE INDEX event_feed_pass ON event_feed (pass_id);
CREATE INDEX event_feed_at ON event_feed (at);
CREATE INDEX event_feed_connection ON event_feed (connection_id) WHERE connection_id IS NOT NULL;
CREATE INDEX event_feed_help ON event_feed (help_request_id) WHERE help_request_id IS NOT NULL;
CREATE INDEX event_feed_scanner ON event_feed (scanner_id) WHERE scanner_id IS NOT NULL;
INSERT INTO event_feed (seq, event_id, org_id, mode, pass_id, template_id, external_id, type, kind, device,
    device_count, actor_type, data, at, connection_id)
  SELECT seq, event_id, org_id, mode, pass_id, template_id, external_id, type, kind, device,
    device_count, actor_type, data, at, connection_id FROM _keep_event_feed ORDER BY seq;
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
  OR (NEW.help_request_id IS NOT NULL AND EXISTS (SELECT 1 FROM scan_help_requests WHERE id = NEW.help_request_id AND org_id = NEW.org_id AND mode = NEW.mode))
  OR (NEW.scanner_id IS NOT NULL AND EXISTS (SELECT 1 FROM scanners WHERE id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode))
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

-- The rebuild drops the 0267 connection fan-out with the table; restored as it was.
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

-- Fan-out of a help or scanner row: no pass, so the endpoint's template filter does not apply: every endpoint
-- subscribed to the type gets it.
CREATE TRIGGER event_feed_scan_fanout AFTER INSERT ON event_feed
WHEN NEW.help_request_id IS NOT NULL OR NEW.scanner_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO webhook_deliveries (endpoint_id, event_seq, org_id, mode)
  SELECT e.id, NEW.seq, NEW.org_id, NEW.mode
  FROM webhook_endpoints e
  WHERE e.org_id = NEW.org_id AND e.mode = NEW.mode
    AND e.status IN ('active', 'paused')
    AND EXISTS (SELECT 1 FROM json_each(e.event_types) t WHERE t.value = NEW.type);
END;

ALTER TABLE scan_help_requests ADD COLUMN escalated_at INTEGER;

-- Emitters: written by trigger so the event commits with its request row. Ids only, never the holder, pass or reason.

CREATE TRIGGER scan_help_opened_feed AFTER INSERT ON scan_help_requests
WHEN NEW.state = 'open'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, help_request_id, type, kind, actor_type, data, at)
  SELECT 'hev-opened-' || NEW.id, NEW.org_id, NEW.mode, NEW.id, 'help_request.opened', 'help_request.opened', NULL,
    json_object('requestId', NEW.id, 'sessionId', NEW.session_id, 'scannerId', NEW.requester_scanner_id,
      'requesterClass', CASE WHEN EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.requester_scanner_id AND s.device_role = 'kiosk' AND s.org_id = NEW.org_id AND s.mode = NEW.mode) THEN 'kiosk' ELSE 'scan' END,
      'kind', NEW.kind, 'topic', NEW.topic, 'level', NEW.level, 'raisedAt', NEW.raised_at),
    NEW.raised_at
  FROM orgs o WHERE o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live');
END;

CREATE TRIGGER scan_help_escalated_feed AFTER UPDATE OF level ON scan_help_requests
WHEN OLD.level <> 'escalated' AND NEW.level = 'escalated'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, help_request_id, type, kind, actor_type, data, at)
  SELECT 'hev-escalated-' || NEW.id, NEW.org_id, NEW.mode, NEW.id, 'help_request.escalated', 'help_request.escalated', NULL,
    json_object('requestId', NEW.id, 'sessionId', NEW.session_id, 'scannerId', NEW.requester_scanner_id,
      'requesterClass', CASE WHEN EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.requester_scanner_id AND s.device_role = 'kiosk' AND s.org_id = NEW.org_id AND s.mode = NEW.mode) THEN 'kiosk' ELSE 'scan' END,
      'kind', NEW.kind, 'topic', NEW.topic, 'level', NEW.level, 'raisedAt', NEW.raised_at),
    COALESCE(NEW.escalated_at, NEW.raised_at)
  FROM orgs o WHERE o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live');
END;

CREATE TRIGGER scan_help_resolved_feed AFTER UPDATE OF state ON scan_help_requests
WHEN OLD.state IN ('open', 'claimed') AND NEW.state IN ('approved', 'denied', 'handled', 'cancelled')
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, help_request_id, type, kind, actor_type, data, at)
  SELECT 'hev-resolved-' || NEW.id, NEW.org_id, NEW.mode, NEW.id, 'help_request.resolved', 'help_request.resolved', NULL,
    json_object('requestId', NEW.id, 'sessionId', NEW.session_id, 'scannerId', NEW.requester_scanner_id,
      'requesterClass', CASE WHEN EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.requester_scanner_id AND s.device_role = 'kiosk' AND s.org_id = NEW.org_id AND s.mode = NEW.mode) THEN 'kiosk' ELSE 'scan' END,
      'kind', NEW.kind, 'topic', NEW.topic, 'level', NEW.level, 'raisedAt', NEW.raised_at,
      'outcome', NEW.state, 'resolvedBy', COALESCE(NEW.resolved_by, 'responder')),
    COALESCE(NEW.decided_at, NEW.raised_at)
  FROM orgs o WHERE o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live');
END;

CREATE TRIGGER scan_help_expired_feed AFTER UPDATE OF state ON scan_help_requests
WHEN OLD.state IN ('open', 'claimed', 'approved') AND NEW.state = 'expired'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, help_request_id, type, kind, actor_type, data, at)
  SELECT 'hev-expired-' || NEW.id, NEW.org_id, NEW.mode, NEW.id, 'help_request.expired', 'help_request.expired', NULL,
    json_object('requestId', NEW.id, 'sessionId', NEW.session_id, 'scannerId', NEW.requester_scanner_id,
      'requesterClass', CASE WHEN EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.requester_scanner_id AND s.device_role = 'kiosk' AND s.org_id = NEW.org_id AND s.mode = NEW.mode) THEN 'kiosk' ELSE 'scan' END,
      'kind', NEW.kind, 'topic', NEW.topic, 'level', NEW.level, 'raisedAt', NEW.raised_at,
      'stage', CASE WHEN OLD.state = 'approved' THEN 'grant' ELSE 'request' END),
    COALESCE(NEW.grant_expires_at, NEW.expires_at)
  FROM orgs o WHERE o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live');
END;

-- A kiosk paused or resumed from a Staff device. The pausing person's name is not in the event.
CREATE TRIGGER scanners_status_feed AFTER UPDATE OF paused_at ON scanners
WHEN NEW.device_role = 'kiosk' AND (OLD.paused_at IS NULL) <> (NEW.paused_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
  SELECT 'hev-scanner-' || lower(hex(randomblob(12))), NEW.org_id, NEW.mode, NEW.id, 'scanner.status_changed',
    'scanner.status_changed', NULL,
    json_object('scannerId', NEW.id, 'sessionId', d.session_id, 'deviceRole', 'kiosk',
      'status', CASE WHEN NEW.paused_at IS NULL THEN 'resumed' ELSE 'paused' END),
    COALESCE(NEW.paused_at, NEW.updated_at)
  FROM scanning_devices d JOIN orgs o ON o.id = NEW.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND NEW.mode = 'live')
  WHERE d.scanner_id = NEW.id AND d.org_id = NEW.org_id
  ORDER BY d.session_id LIMIT 1;
END;
