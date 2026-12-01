-- A sync run that would void too many passes at once stops here until an admin confirms or discards.
CREATE TABLE connection_void_holds (
  connection_id TEXT PRIMARY KEY REFERENCES connections (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id),
  held_at INTEGER NOT NULL,
  planned INTEGER NOT NULL,
  live INTEGER NOT NULL,
  -- Voids are allowed without a hold until this time, after an admin confirmed.
  confirmed_until INTEGER
);
CREATE INDEX connection_void_holds_org ON connection_void_holds (org_id);
