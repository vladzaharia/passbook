-- Staff training practice kit: one Test mirror per Live scanning session, and the persona passes made in it.
-- `template_id` is the pass type the personas are on; `not_found_code` is a scan code no pass holds (P4);
-- `code_salt` keys the code digests the scanner checks a scan against, so no pass code leaves the server.
CREATE TABLE scan_practice_kits (
  live_session_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  test_session_id TEXT NOT NULL UNIQUE,
  template_id TEXT,
  not_found_code TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  edition TEXT NOT NULL,
  synced_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (live_session_id, org_id) REFERENCES scanning_sessions (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (test_session_id, org_id) REFERENCES scanning_sessions (id, org_id) ON DELETE CASCADE
);
CREATE INDEX scan_practice_kits_org ON scan_practice_kits (org_id);
CREATE INDEX scan_practice_kits_live_session ON scan_practice_kits (live_session_id, org_id);
CREATE INDEX scan_practice_kits_test_session ON scan_practice_kits (test_session_id, org_id);

-- A persona pass. `staff_id` NULL with `slot` 0 is a shared printed pass. A person's own pass (Taylor, Avery)
-- starts as a spare (`staff_id` NULL, `slot` 1..n) that a console sync makes; the scanner claims one for the
-- signed-in person (`slot` 0), and a chapter reset retires it (`archived_at`), so the next claim takes the
-- next `generation`. A console sync voids retired passes (`voided_at`). Staff rows are deleted only with
-- their org, whose cascade removes these rows and their passes together.
CREATE TABLE scan_practice_passes (
  pass_id TEXT PRIMARY KEY REFERENCES passes (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  live_session_id TEXT NOT NULL REFERENCES scan_practice_kits (live_session_id) ON DELETE CASCADE,
  persona_id TEXT NOT NULL,
  staff_id TEXT REFERENCES scan_staff (id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  slot INTEGER NOT NULL DEFAULT 0,
  generation INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  voided_at INTEGER
);
CREATE UNIQUE INDEX scan_practice_passes_current ON scan_practice_passes (live_session_id, persona_id, template_id, COALESCE(staff_id, ''), slot)
  WHERE archived_at IS NULL;
CREATE INDEX scan_practice_passes_org ON scan_practice_passes (org_id);
CREATE INDEX scan_practice_passes_staff ON scan_practice_passes (staff_id) WHERE staff_id IS NOT NULL;
CREATE INDEX scan_practice_passes_retired ON scan_practice_passes (live_session_id)
  WHERE archived_at IS NOT NULL AND voided_at IS NULL;
