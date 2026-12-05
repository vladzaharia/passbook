-- Staff training practice kit: one Test mirror per Live scanning session, and the persona passes made in it.
CREATE TABLE scan_practice_kits (
  live_session_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  test_session_id TEXT NOT NULL UNIQUE,
  edition TEXT NOT NULL,
  synced_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (live_session_id, org_id) REFERENCES scanning_sessions (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (test_session_id, org_id) REFERENCES scanning_sessions (id, org_id) ON DELETE CASCADE
);
CREATE INDEX scan_practice_kits_org ON scan_practice_kits (org_id);

-- A persona pass. `staff_id` NULL is a shared printed pass; a staff id is that person's own instance, which a
-- chapter reset retires (`archived_at`) and replaces with the next `generation`.
CREATE TABLE scan_practice_passes (
  pass_id TEXT PRIMARY KEY REFERENCES passes (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  live_session_id TEXT NOT NULL REFERENCES scan_practice_kits (live_session_id) ON DELETE CASCADE,
  persona_id TEXT NOT NULL,
  staff_id TEXT REFERENCES scan_staff (id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE UNIQUE INDEX scan_practice_passes_current ON scan_practice_passes (live_session_id, persona_id, template_id, COALESCE(staff_id, ''))
  WHERE archived_at IS NULL;
CREATE INDEX scan_practice_passes_org ON scan_practice_passes (org_id);
CREATE INDEX scan_practice_passes_staff ON scan_practice_passes (staff_id) WHERE staff_id IS NOT NULL;
