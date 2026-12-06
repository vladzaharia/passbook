-- Look up (identify mode): a read-only ledger of who was identified, never a scan. Holds no holder data.
-- `pass_id` is null on not_found and on a rolling_static read. `used_scan_id` is set by the check-in made from it.
CREATE TABLE scan_identifies (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT,
  actor_key TEXT NOT NULL,
  staff_id TEXT,
  api_key_id TEXT,
  user_id TEXT,
  pass_id TEXT REFERENCES passes (id) ON DELETE CASCADE,
  template_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('identified', 'not_found', 'refused')),
  reason TEXT,
  method TEXT,
  via TEXT NOT NULL CHECK (via IN ('scan', 'lookup', 'help')),
  rolling_step INTEGER,
  notes_shown INTEGER NOT NULL DEFAULT 0,
  recent_shown INTEGER NOT NULL DEFAULT 0,
  used_scan_id TEXT,
  idempotency_key TEXT NOT NULL,
  at INTEGER NOT NULL,
  UNIQUE (actor_key, idempotency_key)
);
CREATE INDEX scan_identifies_org_at ON scan_identifies (org_id, mode, at DESC);
CREATE INDEX scan_identifies_actor ON scan_identifies (actor_key, at DESC);
CREATE INDEX scan_identifies_pass ON scan_identifies (pass_id) WHERE pass_id IS NOT NULL;

CREATE TRIGGER scan_identifies_developer_no_live BEFORE INSERT ON scan_identifies
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- A staff member who may use identify mode on a device that does not allow it for everyone.
ALTER TABLE scan_staff ADD COLUMN identify INTEGER NOT NULL DEFAULT 0 CHECK (identify IN (0, 1));

-- The identify a check-in was made from ("Checked in from Identify").
ALTER TABLE scans ADD COLUMN identify_id TEXT;

-- The flag also grants writing person notes: a change ends every binding of the staff row (beside scan_staff_link_epoch, 0544).
CREATE TRIGGER scan_staff_identify_epoch AFTER UPDATE OF identify ON scan_staff
WHEN NEW.auth_epoch = OLD.auth_epoch AND NEW.identify IS NOT OLD.identify
BEGIN UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE rowid = NEW.rowid; END;
