-- Staff training: one row per person and round for practice progress, one per sign-off. Keyed on the
-- staff id, so the org comes from scan_staff. Progress is written by the scanner client; sign-offs by
-- console users who can edit Staff. Adds only.

CREATE TABLE scan_training_progress (
  staff_id TEXT NOT NULL REFERENCES scan_staff (id) ON DELETE CASCADE,
  round TEXT NOT NULL CHECK (round IN ('scanner', 'desk', 'approval', 'kiosk')),
  state TEXT NOT NULL CHECK (state IN ('not_started', 'in_progress', 'practised')),
  run TEXT CHECK (run IN ('round', 'chapter', 'rusty', 'one_more')),
  current_step TEXT,
  chapter TEXT,
  steps_done TEXT NOT NULL DEFAULT '[]',
  kit_edition TEXT,
  practised_at INTEGER,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0, -- bumped by every write; a write that read an older one retries
  PRIMARY KEY (staff_id, round)
) WITHOUT ROWID;

CREATE TABLE scan_training_signoffs (
  staff_id TEXT NOT NULL REFERENCES scan_staff (id) ON DELETE CASCADE,
  round TEXT NOT NULL CHECK (round IN ('scanner', 'desk', 'approval', 'kiosk')),
  signed_off_by TEXT NOT NULL, -- a user id; kept as a record when the user goes
  signed_off_at INTEGER NOT NULL,
  PRIMARY KEY (staff_id, round)
) WITHOUT ROWID;
