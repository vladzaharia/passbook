-- Outbound ops (X3). A connection reads the event feed from its own cursor and queues ops; off until
-- enabled. `known_next` is the first unconsumed feed row seen at the last run: when it is gone, a gap.
CREATE TABLE connection_outbound (
  connection_id TEXT PRIMARY KEY REFERENCES connections (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  cursor INTEGER NOT NULL DEFAULT 0 CHECK (cursor >= 0),
  known_next INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX connection_outbound_org ON connection_outbound (org_id, enabled, cursor);

-- One op per (connection, event, object): `op_key` is `op:{connection}:{eventSeq}:{object}`.
-- A lane is one link: the object and the pass. Ops of a lane run in `event_seq` order.
CREATE TABLE connection_ops (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  op_key TEXT NOT NULL,
  event_seq INTEGER NOT NULL,
  pass_id TEXT,
  object TEXT NOT NULL CHECK (length(object) BETWEEN 1 AND 64),
  kind TEXT NOT NULL CHECK (kind IN ('create', 'update', 'delete')),
  external_id TEXT,
  fields TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(fields)),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'done', 'dead')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_at INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (connection_id, op_key)
);
CREATE INDEX connection_ops_due ON connection_ops (state, next_at, event_seq);
CREATE INDEX connection_ops_lane ON connection_ops (connection_id, object, pass_id, state, event_seq);
-- Retention deletes finished ops (done, dead) by age.
CREATE INDEX connection_ops_finished ON connection_ops (state, updated_at);

ALTER TABLE connection_runs ADD COLUMN ops_sent INTEGER;
ALTER TABLE connection_runs ADD COLUMN ops_failed INTEGER;
ALTER TABLE connection_runs ADD COLUMN ops_dead INTEGER;
