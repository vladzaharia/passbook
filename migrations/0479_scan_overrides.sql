-- In-person manager overrides (badge sign-in BL6): one row per override, from the summary the requester's
-- device shows to the single-use grant the action's batch spends. Adds only. Holds ids, hashes and levels,
-- never a read, a PIN or a name.
CREATE TABLE scan_overrides (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  requester_staff_id TEXT NOT NULL REFERENCES scan_staff (id) ON DELETE CASCADE,
  requester_auth_epoch INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('act', 'undo')),
  request_hash TEXT NOT NULL,
  summary_hash TEXT NOT NULL,
  binding_hash TEXT NOT NULL,
  receipt TEXT NOT NULL,
  needs TEXT NOT NULL CHECK (needs IN ('manager', 'desk')),
  state TEXT NOT NULL CHECK (state IN ('open', 'pin', 'granted', 'used')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  pin_expires_at INTEGER,
  approver_staff_id TEXT REFERENCES scan_staff (id) ON DELETE CASCADE,
  approver_badge_id TEXT REFERENCES scan_staff_badges (id) ON DELETE CASCADE,
  approver_auth_epoch INTEGER,
  approver_pass_id TEXT,
  approver_credential_gen INTEGER,
  approver_lifecycle_gen INTEGER,
  factor TEXT CHECK (factor IN ('static', 'printed', 'rolling', 'basic-nfc', 'secure-nfc')),
  pin_kind TEXT CHECK (pin_kind IN ('none', 'personal')),
  decided_level TEXT CHECK (decided_level IN ('low', 'medium', 'high', 'top')),
  config_revision INTEGER,
  granted_at INTEGER,
  grant_expires_at INTEGER,
  used_at INTEGER,
  used_scan_id TEXT,
  CHECK (expires_at > created_at),
  CHECK (state = 'open' OR (approver_staff_id IS NOT NULL AND approver_badge_id IS NOT NULL
    AND approver_auth_epoch IS NOT NULL AND factor IS NOT NULL)),
  CHECK (state <> 'pin' OR pin_expires_at IS NOT NULL),
  CHECK (state NOT IN ('granted', 'used') OR (pin_kind IS NOT NULL AND decided_level IS NOT NULL
    AND config_revision IS NOT NULL AND granted_at IS NOT NULL AND grant_expires_at IS NOT NULL)),
  CHECK ((state = 'used') = (used_at IS NOT NULL))
);
CREATE INDEX scan_overrides_org ON scan_overrides (org_id, expires_at);
CREATE INDEX scan_overrides_scanner ON scan_overrides (scanner_id);
CREATE INDEX scan_overrides_requester ON scan_overrides (requester_staff_id);
CREATE INDEX scan_overrides_approver ON scan_overrides (approver_staff_id, granted_at);
CREATE INDEX scan_overrides_cap ON scan_overrides (org_id, approver_staff_id, scanner_id, granted_at);
CREATE INDEX scan_overrides_badge ON scan_overrides (approver_badge_id);

-- The device and the requester belong to the override's org and mode.
CREATE TRIGGER scan_overrides_insert BEFORE INSERT ON scan_overrides
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM scanners WHERE id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode)
      THEN RAISE(ABORT, 'override_scanner_org')
    WHEN NOT EXISTS (SELECT 1 FROM scan_staff WHERE id = NEW.requester_staff_id AND org_id = NEW.org_id)
      THEN RAISE(ABORT, 'override_staff_org')
    WHEN NEW.state <> 'open'
      THEN RAISE(ABORT, 'override_starts_open')
  END;
END;

-- What the summary bound never changes; an approver is set once; a used grant stays used.
CREATE TRIGGER scan_overrides_fixed BEFORE UPDATE ON scan_overrides
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.requester_staff_id IS NOT OLD.requester_staff_id
  OR NEW.requester_auth_epoch IS NOT OLD.requester_auth_epoch OR NEW.kind IS NOT OLD.kind
  OR NEW.request_hash IS NOT OLD.request_hash OR NEW.summary_hash IS NOT OLD.summary_hash
  OR NEW.binding_hash IS NOT OLD.binding_hash OR NEW.receipt IS NOT OLD.receipt
  OR NEW.needs IS NOT OLD.needs OR NEW.created_at IS NOT OLD.created_at
  OR NEW.expires_at IS NOT OLD.expires_at
  OR (OLD.approver_staff_id IS NOT NULL AND (NEW.approver_staff_id IS NOT OLD.approver_staff_id
    OR NEW.approver_badge_id IS NOT OLD.approver_badge_id OR NEW.approver_auth_epoch IS NOT OLD.approver_auth_epoch))
  OR (OLD.state = 'used' AND NEW.state <> 'used')
  OR (OLD.state = 'granted' AND NEW.state NOT IN ('granted', 'used'))
BEGIN SELECT RAISE(ABORT, 'scan_overrides binding is fixed'); END;

-- A developer org holds no Live data.
CREATE TRIGGER scan_overrides_developer_no_live BEFORE INSERT ON scan_overrides
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- "Not me" (BL6): the link that was disowned, and a digest of the pass's code at that time. Linking the same
-- pass again waits until an admin has rotated the code. Disowning also clears the person's badge PIN.
ALTER TABLE scan_staff_badges ADD COLUMN disowned_at INTEGER;
ALTER TABLE scan_staff_badges ADD COLUMN disowned_code_hash TEXT;
CREATE TRIGGER scan_staff_badges_disowned AFTER UPDATE OF disowned_at ON scan_staff_badges
WHEN OLD.disowned_at IS NULL AND NEW.disowned_at IS NOT NULL
BEGIN
  UPDATE scan_staff SET badge_pin_hash = NULL, badge_pin_set_at = NULL, badge_pin_mac_version = NULL
  WHERE id = NEW.staff_id;
END;
