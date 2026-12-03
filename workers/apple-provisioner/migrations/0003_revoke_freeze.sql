-- Set when two revokes of live certificates land within 7 days; revoking stays refused until the owner deletes the row
-- (wrangler d1 execute, owner only: no RPC reaches this table).
CREATE TABLE asc_freeze (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at INTEGER NOT NULL,
  reason TEXT NOT NULL
) STRICT;
