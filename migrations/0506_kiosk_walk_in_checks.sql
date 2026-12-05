-- A kiosk walk-in that must store agreement acceptances leaves one check, written before its pass and closed in the
-- same batch as the acceptances. `required` is the count at issue, so a later settings change never moves it. The
-- walk-in sweep claims a check ('voiding', until the void lands) and voids a pass whose check stayed open past the
-- grace with fewer acceptances than required; a claimed check refuses the walk-in's late acceptances.
CREATE TABLE kiosk_walk_in_checks (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  pass_id TEXT REFERENCES passes (id) ON DELETE SET NULL,
  required INTEGER NOT NULL CHECK (required > 0),
  created_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_reason TEXT CHECK (closed_reason IS NULL OR closed_reason IN
    ('complete', 'voided', 'no_pass', 'inactive', 'desk_admitted', 'failed', 'voiding')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  UNIQUE (scanner_id, idempotency_key),
  CHECK ((closed_at IS NULL) = (closed_reason IS NULL))
);
CREATE INDEX kiosk_walk_in_checks_open ON kiosk_walk_in_checks (created_at) WHERE closed_reason IS NULL OR closed_reason = 'voiding';
CREATE INDEX kiosk_walk_in_checks_org ON kiosk_walk_in_checks (org_id);
CREATE INDEX kiosk_walk_in_checks_pass ON kiosk_walk_in_checks (pass_id);

-- A check's kiosk shares its org and mode.
CREATE TRIGGER kiosk_walk_in_checks_tenant BEFORE INSERT ON kiosk_walk_in_checks
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role = 'kiosk')
BEGIN SELECT RAISE(ABORT, 'kiosk_walk_in_check_tenant'); END;
CREATE TRIGGER kiosk_walk_in_checks_developer_no_live BEFORE INSERT ON kiosk_walk_in_checks
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER kiosk_walk_in_checks_tenant_update BEFORE UPDATE OF scanner_id, org_id, mode ON kiosk_walk_in_checks
WHEN NOT EXISTS (SELECT 1 FROM scanners s WHERE s.id = NEW.scanner_id AND s.org_id = NEW.org_id AND s.mode = NEW.mode AND s.device_role = 'kiosk')
BEGIN SELECT RAISE(ABORT, 'kiosk_walk_in_check_tenant'); END;
