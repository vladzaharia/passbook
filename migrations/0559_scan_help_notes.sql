-- Lines a requester device adds to its own live help request. They live with the request.
CREATE TABLE scan_help_notes (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  request_id TEXT NOT NULL REFERENCES scan_help_requests (id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  body TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  UNIQUE (request_id, idempotency_key)
);
CREATE INDEX scan_help_notes_request ON scan_help_notes (request_id, at);
