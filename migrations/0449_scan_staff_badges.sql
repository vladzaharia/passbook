-- Badge sign-in storage: a pass linked to a staff member, single-use badge challenges, and the personal
-- badge PIN beside the staff PIN. Adds only. Every trigger that moves a staff member's epoch raises
-- auth_bump (0363); none reads the clock.

ALTER TABLE scan_staff ADD COLUMN badge_pin_hash TEXT;
ALTER TABLE scan_staff ADD COLUMN badge_pin_set_at INTEGER;
ALTER TABLE scan_staff ADD COLUMN badge_pin_mac_version INTEGER;

-- A personal PIN set, change or reset ends the person's bindings.
CREATE TRIGGER scan_staff_badge_pin_epoch AFTER UPDATE OF badge_pin_hash, badge_pin_set_at ON scan_staff
WHEN NEW.auth_epoch = OLD.auth_epoch AND (NEW.badge_pin_hash IS NOT OLD.badge_pin_hash OR NEW.badge_pin_set_at IS NOT OLD.badge_pin_set_at)
BEGIN UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE rowid = NEW.rowid; END;

CREATE TABLE scan_staff_badges (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL REFERENCES scan_staff (id) ON DELETE CASCADE,
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  created_by_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  end_cause TEXT CHECK (end_cause IN ('unlinked', 'holder_changed', 'staff_removed', 'pass_removed')),
  CHECK ((ended_at IS NULL) = (end_cause IS NULL))
);
CREATE UNIQUE INDEX scan_staff_badges_active_pass ON scan_staff_badges (pass_id) WHERE ended_at IS NULL;
CREATE INDEX scan_staff_badges_staff ON scan_staff_badges (staff_id, created_at DESC);
CREATE INDEX scan_staff_badges_org ON scan_staff_badges (org_id, created_at DESC);
CREATE INDEX scan_staff_badges_created_by ON scan_staff_badges (created_by_user_id);

-- The staff member and the pass belong to the link's org, and the pass to its mode. At most 3 active
-- links per staff member. A taken id or a second active link on a pass raises here, so an INSERT OR
-- REPLACE cannot delete an old link past its epoch trigger (recursive triggers are off).
CREATE TRIGGER scan_staff_badges_insert BEFORE INSERT ON scan_staff_badges
BEGIN
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM scan_staff_badges WHERE id = NEW.id)
      THEN RAISE(ABORT, 'badge_id_taken')
    WHEN NOT EXISTS (SELECT 1 FROM scan_staff WHERE id = NEW.staff_id AND org_id = NEW.org_id)
      THEN RAISE(ABORT, 'badge_staff_org')
    WHEN NOT EXISTS (SELECT 1 FROM passes WHERE id = NEW.pass_id AND org_id = NEW.org_id AND mode = NEW.mode)
      THEN RAISE(ABORT, 'badge_pass_org')
    WHEN NEW.ended_at IS NULL AND EXISTS (SELECT 1 FROM scan_staff_badges WHERE pass_id = NEW.pass_id AND ended_at IS NULL)
      THEN RAISE(ABORT, 'badge_pass_linked')
    WHEN NEW.ended_at IS NULL AND (SELECT COUNT(*) FROM scan_staff_badges WHERE staff_id = NEW.staff_id AND ended_at IS NULL) >= 3
      THEN RAISE(ABORT, 'badge_limit')
  END;
END;
CREATE TRIGGER scan_staff_badges_fixed BEFORE UPDATE OF id, org_id, staff_id, pass_id, mode, created_at ON scan_staff_badges
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.mode IS NOT OLD.mode OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'scan_staff_badges identity is immutable'); END;
CREATE TRIGGER scan_staff_badges_ended_once BEFORE UPDATE OF ended_at, end_cause ON scan_staff_badges
WHEN OLD.ended_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'badge_ended'); END;

-- A link made or ended ends the person's bindings (a cascade removing an active link counts as ending it).
CREATE TRIGGER scan_staff_badges_epoch_insert AFTER INSERT ON scan_staff_badges
WHEN NEW.ended_at IS NULL
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = NEW.staff_id; END;
CREATE TRIGGER scan_staff_badges_epoch_end AFTER UPDATE OF ended_at ON scan_staff_badges
WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = NEW.staff_id; END;
CREATE TRIGGER scan_staff_badges_epoch_delete AFTER DELETE ON scan_staff_badges
WHEN OLD.ended_at IS NULL
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = OLD.staff_id; END;

-- A new holder, or a pass moved to another org or mode, ends the link. The first claim of the pass
-- (no owner yet, same address, an account that owns the address) is the same person and keeps it. The end time is never earlier than the
-- link, nor than the pass's previous modified_at, and is never the clock.
CREATE TRIGGER passes_holder_ends_badge AFTER UPDATE OF holder_email, owner_user_id, org_id, mode ON passes
WHEN NEW.holder_email IS NOT OLD.holder_email OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR (NEW.owner_user_id IS NOT OLD.owner_user_id AND NOT (OLD.owner_user_id IS NULL AND NEW.holder_email IS OLD.holder_email
    AND EXISTS (SELECT 1 FROM user_emails e WHERE e.user_id = NEW.owner_user_id AND e.email = NEW.holder_email)))
BEGIN
  UPDATE scan_staff_badges SET ended_at = MAX(NEW.modified_at, OLD.modified_at, created_at), end_cause = 'holder_changed'
  WHERE pass_id = NEW.id AND ended_at IS NULL;
END;

-- A staff member moved to another org: links of the old org end.
CREATE TRIGGER scan_staff_org_ends_badge AFTER UPDATE OF org_id ON scan_staff
WHEN NEW.org_id IS NOT OLD.org_id
BEGIN
  UPDATE scan_staff_badges SET ended_at = MAX(NEW.updated_at, created_at), end_cause = 'staff_removed'
  WHERE staff_id = NEW.id AND org_id IS NOT NEW.org_id AND ended_at IS NULL;
END;

-- The org's badge switch moved: every staff member of the org is signed out.
CREATE TRIGGER settings_badges_switch_insert AFTER INSERT ON settings
WHEN NEW.key = 'scan.badges.enabled' AND NEW.scope GLOB 'org:*' AND json_extract(NEW.value, '$') IS NOT 0
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE org_id = substr(NEW.scope, 5); END;
CREATE TRIGGER settings_badges_switch_update AFTER UPDATE OF value ON settings
WHEN NEW.key = 'scan.badges.enabled' AND NEW.scope GLOB 'org:*' AND json_extract(NEW.value, '$') IS NOT json_extract(OLD.value, '$')
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE org_id = substr(NEW.scope, 5); END;
CREATE TRIGGER settings_badges_switch_delete AFTER DELETE ON settings
WHEN OLD.key = 'scan.badges.enabled' AND OLD.scope GLOB 'org:*' AND json_extract(OLD.value, '$') IS NOT 0
BEGIN UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE org_id = substr(OLD.scope, 5); END;

-- A badge read waiting for its PIN, or an override waiting for the Manager. Single use, short-lived,
-- bound to the device, and to the staff member's epoch when known. Holds hashes and ids only, never a read
-- or a PIN.
CREATE TABLE scan_badge_challenges (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  staff_id TEXT REFERENCES scan_staff (id) ON DELETE CASCADE,
  badge_id TEXT REFERENCES scan_staff_badges (id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('sign_in', 'step_up', 'override')),
  factor TEXT CHECK (factor IN ('static', 'printed', 'rolling', 'basic-nfc', 'secure-nfc')),
  request_hash TEXT,
  summary_hash TEXT,
  staff_auth_epoch INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  CHECK (expires_at > created_at)
);
CREATE INDEX scan_badge_challenges_org ON scan_badge_challenges (org_id, expires_at);
CREATE INDEX scan_badge_challenges_scanner ON scan_badge_challenges (scanner_id);
CREATE INDEX scan_badge_challenges_staff ON scan_badge_challenges (staff_id);
CREATE INDEX scan_badge_challenges_badge ON scan_badge_challenges (badge_id);

-- The scanner, the staff member and the badge belong to the challenge's org; the badge is the staff
-- member's, active, and of the scanner's mode. A badge challenge names its staff member, so it carries the epoch.
CREATE TRIGGER scan_badge_challenges_insert BEFORE INSERT ON scan_badge_challenges
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM scanners WHERE id = NEW.scanner_id AND org_id = NEW.org_id)
      THEN RAISE(ABORT, 'challenge_scanner_org')
    WHEN NEW.staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM scan_staff WHERE id = NEW.staff_id AND org_id = NEW.org_id)
      THEN RAISE(ABORT, 'challenge_staff_org')
    WHEN NEW.badge_id IS NOT NULL AND NEW.staff_id IS NULL
      THEN RAISE(ABORT, 'challenge_badge_staff')
    WHEN NEW.badge_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM scan_staff_badges b JOIN scanners s ON s.id = NEW.scanner_id
      WHERE b.id = NEW.badge_id AND b.org_id = NEW.org_id AND b.mode = s.mode AND b.ended_at IS NULL
        AND b.staff_id = NEW.staff_id)
      THEN RAISE(ABORT, 'challenge_badge')
  END;
END;

-- A developer org holds no Live rows. mode and org_id are fixed after insert, so the insert guard is enough.
CREATE TRIGGER scan_staff_badges_developer_no_live BEFORE INSERT ON scan_staff_badges
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
