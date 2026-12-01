-- Conflicts of two-way connections (X6). A field changed on both sides: the mapping's master wins and
-- the loser is kept here, one open row per (connection, pass, field). `rule` says why the winner won.
CREATE TABLE connection_conflicts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  pass_id TEXT NOT NULL,
  object TEXT NOT NULL CHECK (length(object) BETWEEN 1 AND 64),
  field TEXT NOT NULL CHECK (length(field) BETWEEN 1 AND 64),
  platform_value TEXT CHECK (platform_value IS NULL OR json_valid(platform_value)),
  external_value TEXT CHECK (external_value IS NULL OR json_valid(external_value)),
  winner TEXT NOT NULL CHECK (winner IN ('platform', 'external')),
  rule TEXT NOT NULL CHECK (rule IN ('master', 'lock')),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved')),
  kept TEXT CHECK (kept IN ('platform', 'external')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER,
  CHECK ((state = 'resolved') = (kept IS NOT NULL))
);
CREATE UNIQUE INDEX connection_conflicts_open
  ON connection_conflicts (connection_id, pass_id, field) WHERE state = 'open';
CREATE INDEX connection_conflicts_list ON connection_conflicts (org_id, connection_id, id);

-- A field an admin holds on the platform side: inbound never overwrites it.
CREATE TABLE connection_field_locks (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  pass_id TEXT NOT NULL,
  field TEXT NOT NULL CHECK (length(field) BETWEEN 1 AND 64),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (connection_id, pass_id, field)
);
CREATE INDEX connection_field_locks_org ON connection_field_locks (org_id, connection_id);

-- A new conflict reaches the outbound feed in the same statement. Re-detecting an open one updates the
-- row and raises nothing. Connection events are never forwarded back to a connection (feed.ts).
CREATE TRIGGER connection_conflicts_feed AFTER INSERT ON connection_conflicts
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
BEGIN
  INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, connection_id, type, kind, actor_type, data, at)
  SELECT 'cev-conflict-' || NEW.id, NEW.org_id, 'live', NEW.connection_id, 'connection.conflict',
    'connection.conflict', NULL,
    json_object('passId', NEW.pass_id, 'object', NEW.object, 'field', NEW.field,
      'winner', NEW.winner, 'rule', NEW.rule), NEW.created_at
  FROM orgs o WHERE o.id = NEW.org_id AND o.status = 'active' AND o.kind <> 'developer';
END;
