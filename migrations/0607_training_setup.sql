-- Print staff kit: one session's saved training setup and paper choices. `printed_edition` is the Door guide
-- edition the saved setup last printed; the console compares it with the current one for "Staff kit out of date".
CREATE TABLE scan_training_setups (
  session_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  setup TEXT NOT NULL,
  controls TEXT NOT NULL,
  printed_edition TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  FOREIGN KEY (session_id, org_id) REFERENCES scanning_sessions (id, org_id) ON DELETE CASCADE
);
CREATE INDEX scan_training_setups_org ON scan_training_setups (org_id, updated_at);
CREATE INDEX scan_training_setups_session_org ON scan_training_setups (session_id, org_id);
