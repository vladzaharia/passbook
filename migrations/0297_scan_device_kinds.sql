-- Device kinds (staff-device-architecture.md §9.1, surface-model.md §4.3): the one rebuild of `scanners`.
-- `device_role` gains `kiosk`; a Staff device gains ownership, a sign-in ceiling, alerts, coverage and the time of
-- its last PIN proof. This is the only rebuild: later scanner migrations add columns with ADD COLUMN.
--
-- Rebuild, the 0128 pattern rather than 0181's: `scanners` has five ON DELETE CASCADE children, and D1 keeps foreign
-- keys on, so DROP TABLE scanners would empty them. The closure (scanners <- scanner_templates, scanner_setups,
-- scanning_devices, api_key_terminals, tag_enrollments) is copied to _keep_*, dropped leaf first, recreated parent
-- first and restored; indexes come back with the tables and the 29 triggers after the rows, word for word from the
-- schema 0247 leaves, except scanners_config_epoch, which also fences the new admin-set columns. Restoring before the
-- triggers keeps the insert guards (pending-only enrolments, unused keys) and the epoch bumps off the copied rows.
-- test/scanner-device-kinds-migration.test.ts diffs the whole sqlite_master before and after.

-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_scanners AS SELECT * FROM scanners;
CREATE TABLE _keep_scanner_templates AS SELECT * FROM scanner_templates;
CREATE TABLE _keep_scanner_setups AS SELECT * FROM scanner_setups;
CREATE TABLE _keep_scanning_devices AS SELECT * FROM scanning_devices;
CREATE TABLE _keep_api_key_terminals AS SELECT * FROM api_key_terminals;
CREATE TABLE _keep_tag_enrollments AS SELECT * FROM tag_enrollments;
DROP TABLE tag_enrollments;
DROP TABLE api_key_terminals;
DROP TABLE scanning_devices;
DROP TABLE scanner_setups;
DROP TABLE scanner_templates;
DROP TABLE scanners;

CREATE TABLE scanners (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  kind TEXT NOT NULL CHECK (kind IN ('device', 'terminal', 'display')),  -- a display never scans; a terminal always does
  device_role TEXT NOT NULL DEFAULT 'scan' CHECK (device_role IN ('scan', 'customer', 'monitor', 'kiosk')),
  name TEXT NOT NULL,
  event_id TEXT REFERENCES scan_events (id) ON DELETE SET NULL,
  settings TEXT NOT NULL CHECK (json_valid(settings)),
  time_zone TEXT NOT NULL,
  token_prefix TEXT UNIQUE,
  token_hash TEXT,
  csrf_secret TEXT,
  pair_code_hash TEXT UNIQUE,
  pair_expires_at INTEGER,
  pair_created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  paired_at INTEGER,
  paired_label TEXT,               -- "iPhone · Safari", parsed from the user agent
  expires_at INTEGER,
  last_seen_at INTEGER,
  last_ip_prefix TEXT,
  staff_id TEXT REFERENCES scan_staff (id) ON DELETE SET NULL,
  staff_since INTEGER,
  staff_seen_at INTEGER,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revoked_at INTEGER,
  credential_epoch INTEGER NOT NULL DEFAULT 1,
  config_epoch INTEGER NOT NULL DEFAULT 1,
  contact_at INTEGER,
  contact_prev_at INTEGER,
  online_since INTEGER,
  ownership TEXT NOT NULL DEFAULT 'shared' CHECK (ownership IN ('shared', 'personal')),
  -- Null on a Personal device too: a Scan as Admin device is Personal with no staff member.
  personal_staff_id TEXT REFERENCES scan_staff (id) ON DELETE SET NULL,
  sign_in_ceiling TEXT NOT NULL DEFAULT 'manager' CHECK (sign_in_ceiling IN ('door', 'desk', 'manager')),
  -- Null: the layout's default (a Shared Handheld badges; a Console or a Personal device rings).
  alerts TEXT CHECK (alerts IS NULL OR alerts IN ('ring', 'badge', 'off')),
  -- Zone ids in the device's session; null is every zone.
  coverage TEXT CHECK (coverage IS NULL OR (json_valid(coverage) AND json_type(coverage) = 'array')),
  staff_confirmed_at INTEGER,
  CHECK ((token_hash IS NULL) = (token_prefix IS NULL)),
  CHECK (kind <> 'terminal' OR csrf_secret IS NULL),
  CHECK (kind <> 'terminal' OR device_role = 'scan'),
  CHECK (kind <> 'display' OR device_role IN ('customer', 'monitor')),
  CHECK (ownership = 'shared' OR (device_role = 'scan' AND kind = 'device')),
  CHECK (ownership = 'personal' OR personal_staff_id IS NULL)
);
CREATE INDEX scanners_created_by ON scanners (created_by);
CREATE INDEX scanners_event ON scanners (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX scanners_org ON scanners (org_id, mode, id DESC);
CREATE UNIQUE INDEX scanners_org_name ON scanners (org_id, mode, name COLLATE NOCASE) WHERE revoked_at IS NULL;
CREATE INDEX scanners_pair_created_by ON scanners (pair_created_by);
CREATE UNIQUE INDEX scanners_session_scope ON scanners(id,org_id);
CREATE INDEX scanners_staff ON scanners (staff_id) WHERE staff_id IS NOT NULL;
CREATE INDEX scanners_personal_staff ON scanners (personal_staff_id) WHERE personal_staff_id IS NOT NULL;

CREATE TABLE scanner_templates (
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  template_id TEXT NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
  PRIMARY KEY (scanner_id, template_id)
);
CREATE INDEX scanner_templates_template ON scanner_templates (template_id);

CREATE TABLE scanner_setups (
  scanner_id TEXT PRIMARY KEY REFERENCES scanners(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK(mode IN ('live','test')),
  admin_session INTEGER NOT NULL DEFAULT 0 CHECK(admin_session IN (0,1)),
  admin_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  watch TEXT CHECK(watch IS NULL OR json_valid(watch))
);
CREATE INDEX scanner_setups_org ON scanner_setups(org_id);
CREATE INDEX scanner_setups_owner ON scanner_setups(org_id,mode,admin_user_id);
CREATE INDEX scanner_setups_user ON scanner_setups(admin_user_id);

CREATE TABLE scanning_devices (
  scanner_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  surface TEXT NOT NULL DEFAULT 'auto' CHECK(surface IN ('auto','phone','operator','desk','customer')),
  effective_surface TEXT NOT NULL DEFAULT 'phone' CHECK(effective_surface IN ('phone','operator','desk','customer')),
  overrides TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(overrides)),
  capabilities TEXT CHECK(capabilities IS NULL OR json_valid(capabilities)),
  reported_at INTEGER,
  admin_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  device_key TEXT,
  FOREIGN KEY(session_id,org_id) REFERENCES scanning_sessions(id,org_id),
  FOREIGN KEY(scanner_id,org_id) REFERENCES scanners(id,org_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX scanning_devices_admin ON scanning_devices(session_id,admin_user_id,device_key)
  WHERE admin_user_id IS NOT NULL AND device_key IS NOT NULL;
CREATE INDEX scanning_devices_admin_user ON scanning_devices(admin_user_id);
CREATE INDEX scanning_devices_scanner_scope ON scanning_devices(scanner_id,org_id);
CREATE INDEX scanning_devices_session ON scanning_devices(session_id,org_id,mode);

CREATE TABLE api_key_terminals (
  key_id TEXT NOT NULL REFERENCES api_keys (id) ON DELETE CASCADE,
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  PRIMARY KEY (key_id, scanner_id)
) WITHOUT ROWID;
CREATE INDEX api_key_terminals_scanner ON api_key_terminals (scanner_id);

CREATE TABLE tag_enrollments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('pass', 'user')),
  -- The pass owner at request time, user scope only.
  user_id TEXT,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'done', 'cancelled', 'declined', 'expired', 'failed')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at - created_at BETWEEN 1 AND 90000),
  -- The pass's credential generation and owner when asked: completion needs them unchanged.
  holder_generation INTEGER NOT NULL,
  holder_owner TEXT,
  -- The device fetched the request and shows it.
  shown_at INTEGER,
  ended_at INTEGER,
  binding_id TEXT REFERENCES tag_bindings (id) ON DELETE SET NULL,
  error_code TEXT,
  CHECK ((scope = 'user') = (user_id IS NOT NULL)),
  CHECK ((state = 'pending') = (ended_at IS NULL))
);
CREATE INDEX tag_enrollments_binding ON tag_enrollments (binding_id) WHERE binding_id IS NOT NULL;
CREATE INDEX tag_enrollments_ended ON tag_enrollments (ended_at) WHERE ended_at IS NOT NULL;
CREATE INDEX tag_enrollments_org ON tag_enrollments (org_id, mode, created_at);
CREATE UNIQUE INDEX tag_enrollments_pass ON tag_enrollments (pass_id) WHERE state = 'pending';
CREATE UNIQUE INDEX tag_enrollments_scanner ON tag_enrollments (scanner_id) WHERE state = 'pending';

INSERT INTO scanners (id, org_id, mode, kind, device_role, name, event_id, settings, time_zone, token_prefix, token_hash, csrf_secret, pair_code_hash, pair_expires_at, pair_created_by, paired_at, paired_label, expires_at, last_seen_at, last_ip_prefix, staff_id, staff_since, staff_seen_at, created_by, created_at, updated_at, revoked_at, credential_epoch, config_epoch, contact_at, contact_prev_at, online_since)
  SELECT id, org_id, mode, kind, device_role, name, event_id, settings, time_zone, token_prefix, token_hash, csrf_secret, pair_code_hash, pair_expires_at, pair_created_by, paired_at, paired_label, expires_at, last_seen_at, last_ip_prefix, staff_id, staff_since, staff_seen_at, created_by, created_at, updated_at, revoked_at, credential_epoch, config_epoch, contact_at, contact_prev_at, online_since
  FROM _keep_scanners ORDER BY rowid;
INSERT INTO scanner_templates (scanner_id, template_id)
  SELECT scanner_id, template_id FROM _keep_scanner_templates ORDER BY rowid;
INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id, watch)
  SELECT scanner_id, org_id, mode, admin_session, admin_user_id, watch FROM _keep_scanner_setups ORDER BY rowid;
INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, surface, effective_surface, overrides, capabilities, reported_at, admin_user_id, device_key)
  SELECT scanner_id, session_id, org_id, mode, surface, effective_surface, overrides, capabilities, reported_at, admin_user_id, device_key
  FROM _keep_scanning_devices ORDER BY rowid;
INSERT INTO api_key_terminals (key_id, scanner_id) SELECT key_id, scanner_id FROM _keep_api_key_terminals ORDER BY rowid;
INSERT INTO tag_enrollments (id, org_id, mode, pass_id, scanner_id, requested_by, scope, user_id, state, created_at, expires_at, holder_generation, holder_owner, shown_at, ended_at, binding_id, error_code)
  SELECT id, org_id, mode, pass_id, scanner_id, requested_by, scope, user_id, state, created_at, expires_at, holder_generation, holder_owner, shown_at, ended_at, binding_id, error_code
  FROM _keep_tag_enrollments ORDER BY rowid;
DROP TABLE _keep_tag_enrollments;
DROP TABLE _keep_api_key_terminals;
DROP TABLE _keep_scanning_devices;
DROP TABLE _keep_scanner_setups;
DROP TABLE _keep_scanner_templates;
DROP TABLE _keep_scanners;

-- Triggers in their original order, word for word but the one marked.
CREATE TRIGGER scanner_setups_mode AFTER UPDATE OF mode ON scanners BEGIN
  UPDATE scanner_setups SET mode=NEW.mode WHERE scanner_id=NEW.id;
END;
CREATE TRIGGER scanner_setups_revoked AFTER UPDATE OF revoked_at ON scanners WHEN NEW.revoked_at IS NOT NULL BEGIN
  UPDATE scanner_setups SET admin_user_id=NULL WHERE scanner_id=NEW.id;
END;
CREATE TRIGGER scanners_retire_id AFTER DELETE ON scanners
BEGIN
  INSERT INTO retired_scanner_ids (id) VALUES (OLD.id);
END;
CREATE TRIGGER scanners_id_immutable BEFORE UPDATE OF id ON scanners
WHEN NEW.id IS NOT OLD.id
BEGIN
  SELECT RAISE(ABORT, 'scanner ID is immutable');
END;
CREATE TRIGGER scanners_revision_no_replace BEFORE INSERT ON scanners
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM scanners WHERE id = NEW.id)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.id') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM retired_scanner_ids WHERE id = NEW.id)
    THEN RAISE(ABORT, 'scanner ID is retired') END;
  SELECT CASE WHEN NEW.token_prefix IS NOT NULL AND EXISTS
    (SELECT 1 FROM scanners WHERE token_prefix = NEW.token_prefix)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.token_prefix') END;
  SELECT CASE WHEN NEW.pair_code_hash IS NOT NULL AND EXISTS
    (SELECT 1 FROM scanners WHERE pair_code_hash = NEW.pair_code_hash)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.pair_code_hash') END;
  SELECT CASE WHEN NEW.revoked_at IS NULL AND EXISTS
    (SELECT 1 FROM scanners WHERE org_id = NEW.org_id AND mode = NEW.mode
      AND name = NEW.name COLLATE NOCASE AND revoked_at IS NULL)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.org_id, scanners.mode, scanners.name') END;
END;
CREATE TRIGGER scanners_credential_epoch AFTER UPDATE OF token_hash, token_prefix, csrf_secret, revoked_at, expires_at, org_id, mode, kind, pair_code_hash, paired_at ON scanners
WHEN NEW.credential_epoch = OLD.credential_epoch AND (NEW.token_hash IS NOT OLD.token_hash OR NEW.token_prefix IS NOT OLD.token_prefix OR NEW.csrf_secret IS NOT OLD.csrf_secret OR NEW.revoked_at IS NOT OLD.revoked_at OR NEW.expires_at IS NOT OLD.expires_at OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.kind IS NOT OLD.kind OR NEW.pair_code_hash IS NOT OLD.pair_code_hash OR NEW.paired_at IS NOT OLD.paired_at)
BEGIN UPDATE scanners SET credential_epoch = credential_epoch + 1 WHERE rowid = NEW.rowid; END;
-- Changed: the five admin-set Staff device columns move config_epoch too; staff_confirmed_at is volatile.
CREATE TRIGGER scanners_config_epoch AFTER UPDATE OF device_role, event_id, settings, time_zone, ownership, personal_staff_id, sign_in_ceiling, alerts, coverage ON scanners
WHEN NEW.config_epoch = OLD.config_epoch AND (NEW.device_role IS NOT OLD.device_role OR NEW.event_id IS NOT OLD.event_id OR NEW.settings IS NOT OLD.settings OR NEW.time_zone IS NOT OLD.time_zone OR NEW.ownership IS NOT OLD.ownership OR NEW.personal_staff_id IS NOT OLD.personal_staff_id OR NEW.sign_in_ceiling IS NOT OLD.sign_in_ceiling OR NEW.alerts IS NOT OLD.alerts OR NEW.coverage IS NOT OLD.coverage)
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE rowid = NEW.rowid; END;
CREATE TRIGGER scanners_credential_epoch_monotonic BEFORE UPDATE OF credential_epoch ON scanners
WHEN NEW.credential_epoch < OLD.credential_epoch
BEGIN SELECT RAISE(ABORT, 'epoch_monotonic'); END;
CREATE TRIGGER scanners_config_epoch_monotonic BEFORE UPDATE OF config_epoch ON scanners
WHEN NEW.config_epoch < OLD.config_epoch
BEGIN SELECT RAISE(ABORT, 'epoch_monotonic'); END;
CREATE TRIGGER scanners_fixed_columns BEFORE UPDATE OF created_at, created_by ON scanners
WHEN NEW.created_at IS NOT OLD.created_at OR (NEW.created_by IS NOT OLD.created_by AND NOT (OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
    AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.created_by)))
BEGIN SELECT RAISE(ABORT, 'scanners identity is immutable'); END;
CREATE TRIGGER scanning_devices_config_insert AFTER INSERT ON scanning_devices
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id = NEW.scanner_id; END;
CREATE TRIGGER scanning_devices_config_update AFTER UPDATE OF scanner_id, session_id, org_id, mode, surface, effective_surface, overrides, admin_user_id, device_key ON scanning_devices
WHEN NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.surface IS NOT OLD.surface OR NEW.effective_surface IS NOT OLD.effective_surface OR NEW.overrides IS NOT OLD.overrides OR NEW.admin_user_id IS NOT OLD.admin_user_id OR NEW.device_key IS NOT OLD.device_key
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id IN (NEW.scanner_id, OLD.scanner_id); END;
CREATE TRIGGER scanning_devices_no_replace BEFORE INSERT ON scanning_devices
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM scanning_devices WHERE scanner_id = NEW.scanner_id)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanning_devices.scanner_id') END;
  -- The partial unique index scanning_devices_admin (0024): a REPLACE would drop the other scanner's row.
  SELECT CASE WHEN NEW.admin_user_id IS NOT NULL AND NEW.device_key IS NOT NULL AND EXISTS (
      SELECT 1 FROM scanning_devices WHERE session_id = NEW.session_id
        AND admin_user_id = NEW.admin_user_id AND device_key = NEW.device_key)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanning_devices.session_id, scanning_devices.admin_user_id, scanning_devices.device_key') END;
END;
CREATE TRIGGER scanning_devices_config_delete AFTER DELETE ON scanning_devices
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id = OLD.scanner_id; END;
CREATE TRIGGER scanner_templates_config_insert AFTER INSERT ON scanner_templates
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id = NEW.scanner_id; END;
CREATE TRIGGER scanner_templates_config_update AFTER UPDATE OF scanner_id, template_id ON scanner_templates
WHEN NEW.scanner_id IS NOT OLD.scanner_id OR NEW.template_id IS NOT OLD.template_id
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id IN (NEW.scanner_id, OLD.scanner_id); END;
CREATE TRIGGER scanner_templates_config_delete AFTER DELETE ON scanner_templates
BEGIN UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id = OLD.scanner_id; END;
CREATE TRIGGER scanners_updated_at_monotonic BEFORE UPDATE OF updated_at ON scanners
WHEN NEW.updated_at < OLD.updated_at
BEGIN
  SELECT RAISE(ABORT, 'scanner updated_at must not decrease');
END;
CREATE TRIGGER scanners_revision_no_replace_update
BEFORE UPDATE OF id, token_prefix, pair_code_hash, org_id, mode, name, revoked_at ON scanners
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM scanners WHERE id = NEW.id AND rowid != OLD.rowid)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.id') END;
  SELECT CASE WHEN NEW.token_prefix IS NOT NULL AND EXISTS
    (SELECT 1 FROM scanners WHERE token_prefix = NEW.token_prefix AND rowid != OLD.rowid)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.token_prefix') END;
  SELECT CASE WHEN NEW.pair_code_hash IS NOT NULL AND EXISTS
    (SELECT 1 FROM scanners WHERE pair_code_hash = NEW.pair_code_hash AND rowid != OLD.rowid)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.pair_code_hash') END;
  SELECT CASE WHEN NEW.revoked_at IS NULL AND EXISTS
    (SELECT 1 FROM scanners WHERE org_id = NEW.org_id AND mode = NEW.mode
      AND name = NEW.name COLLATE NOCASE AND revoked_at IS NULL AND rowid != OLD.rowid)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: scanners.org_id, scanners.mode, scanners.name') END;
END;
CREATE TRIGGER api_key_terminals_immutable BEFORE UPDATE ON api_key_terminals
BEGIN SELECT RAISE(ABORT, 'api key terminals are immutable'); END;
CREATE TRIGGER api_key_terminals_new_key_only BEFORE INSERT ON api_key_terminals
WHEN EXISTS (SELECT 1 FROM api_keys k WHERE k.id = NEW.key_id AND (k.last_used_at IS NOT NULL OR k.revoked_at IS NOT NULL))
  OR NOT EXISTS (SELECT 1 FROM api_keys k, scanners s WHERE k.id = NEW.key_id AND s.id = NEW.scanner_id
    AND s.org_id = k.org_id AND s.mode = k.mode AND s.kind = 'terminal')
BEGIN SELECT RAISE(ABORT, 'a key is bound to terminals of its own org and mode when minted'); END;
CREATE TRIGGER api_key_terminals_no_delete BEFORE DELETE ON api_key_terminals
WHEN EXISTS (SELECT 1 FROM api_keys k WHERE k.id = OLD.key_id) AND EXISTS (SELECT 1 FROM scanners s WHERE s.id = OLD.scanner_id)
BEGIN SELECT RAISE(ABORT, 'api key terminals are immutable'); END;
CREATE TRIGGER tag_enrollments_insert_check BEFORE INSERT ON tag_enrollments
BEGIN
  SELECT RAISE(ABORT, 'enrollment_pending') WHERE NEW.state <> 'pending';
  SELECT RAISE(ABORT, 'enrollment_tenant') WHERE NOT EXISTS (
    SELECT 1 FROM passes p JOIN scanners s ON s.org_id = p.org_id AND s.mode = p.mode
    WHERE p.id = NEW.pass_id AND s.id = NEW.scanner_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode
      AND p.deleted_at IS NULL AND s.revoked_at IS NULL AND s.device_role = 'scan' AND s.kind = 'device');
  SELECT RAISE(ABORT, 'enrollment_owner') WHERE NEW.scope = 'user'
    AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.owner_user_id = NEW.user_id);
END;
CREATE TRIGGER tag_enrollments_update_check BEFORE UPDATE ON tag_enrollments
BEGIN
  -- A finished request keeps its row; only the binding it made may go (the foreign key sets it NULL).
  SELECT RAISE(ABORT, 'enrollment_immutable') WHERE (OLD.state <> 'pending'
      AND NOT (NEW.binding_id IS NULL AND OLD.binding_id IS NOT NULL AND NEW.state IS OLD.state
        AND NEW.ended_at IS OLD.ended_at AND NEW.error_code IS OLD.error_code AND NEW.shown_at IS OLD.shown_at))
    OR NEW.holder_generation IS NOT OLD.holder_generation OR NEW.holder_owner IS NOT OLD.holder_owner
    OR NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
    OR NEW.pass_id IS NOT OLD.pass_id OR NEW.scanner_id IS NOT OLD.scanner_id
    OR NEW.requested_by IS NOT OLD.requested_by OR NEW.scope IS NOT OLD.scope
    OR NEW.user_id IS NOT OLD.user_id OR NEW.created_at IS NOT OLD.created_at
    OR NEW.expires_at IS NOT OLD.expires_at
    OR (OLD.shown_at IS NOT NULL AND NEW.shown_at IS NOT OLD.shown_at);
END;
CREATE TRIGGER scanners_developer_test_only_insert BEFORE INSERT ON scanners
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live scanner'); END;
CREATE TRIGGER scanners_developer_test_only_update BEFORE UPDATE OF mode ON scanners
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live scanner'); END;
CREATE TRIGGER scanner_setups_developer_no_live BEFORE INSERT ON scanner_setups
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scanning_devices_developer_no_live BEFORE INSERT ON scanning_devices
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER tag_enrollments_developer_no_live BEFORE INSERT ON tag_enrollments
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scanners_personal_staff_org_insert BEFORE INSERT ON scanners
WHEN NEW.personal_staff_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM scan_staff s WHERE s.id = NEW.personal_staff_id AND s.org_id = NEW.org_id)
BEGIN SELECT RAISE(ABORT, 'personal_staff_org'); END;
CREATE TRIGGER scanners_personal_staff_org_update BEFORE UPDATE OF personal_staff_id ON scanners
WHEN NEW.personal_staff_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM scan_staff s WHERE s.id = NEW.personal_staff_id AND s.org_id = NEW.org_id)
BEGIN SELECT RAISE(ABORT, 'personal_staff_org'); END;
-- rebuild:end

-- Surface model §4.3, with the triggers live so the epochs move as an edit would.
-- A Monitor with desk actions (read from its session when it is in one, else its own settings) becomes a Staff device on the Console layout; leaving the display kind bumps its
-- credential epoch, which it needs: it gains authority.
UPDATE scanning_devices SET surface = 'operator', effective_surface = 'operator'
  WHERE scanner_id IN (SELECT sc.id FROM scanners sc WHERE sc.device_role = 'monitor' AND
    CASE WHEN EXISTS (SELECT 1 FROM scanning_devices d WHERE d.scanner_id = sc.id)
      THEN (SELECT json_extract(ss.settings, '$.deskActions') FROM scanning_devices d JOIN scanning_sessions ss ON ss.id = d.session_id WHERE d.scanner_id = sc.id)
      ELSE json_extract(sc.settings, '$.deskActions') END = 1);
UPDATE scanners SET device_role = 'scan', kind = 'device' WHERE id IN (
  SELECT sc.id FROM scanners sc WHERE sc.device_role = 'monitor' AND
    CASE WHEN EXISTS (SELECT 1 FROM scanning_devices d WHERE d.scanner_id = sc.id)
      THEN (SELECT json_extract(ss.settings, '$.deskActions') FROM scanning_devices d JOIN scanning_sessions ss ON ss.id = d.session_id WHERE d.scanner_id = sc.id)
      ELSE json_extract(sc.settings, '$.deskActions') END = 1);
UPDATE scanners SET settings = json_remove(settings, '$.deskActions') WHERE json_type(settings, '$.deskActions') IS NOT NULL;
UPDATE scanning_sessions SET settings = json_remove(settings, '$.deskActions') WHERE json_type(settings, '$.deskActions') IS NOT NULL;
UPDATE scanning_devices SET overrides = json_remove(overrides, '$.deskActions') WHERE json_type(overrides, '$.deskActions') IS NOT NULL;
-- A Staff device on the desk surface is a Console; one on the customer surface goes back to automatic.
UPDATE scanning_devices SET
    surface = CASE surface WHEN 'desk' THEN 'operator' WHEN 'customer' THEN 'auto' ELSE surface END,
    effective_surface = CASE effective_surface WHEN 'desk' THEN 'operator' WHEN 'customer' THEN 'phone' ELSE effective_surface END
  WHERE scanner_id IN (SELECT id FROM scanners WHERE device_role = 'scan')
    AND (surface IN ('desk', 'customer') OR effective_surface IN ('desk', 'customer'));
-- A Screen keeps the stored marker its role reads from until the surface column goes (SD12).
UPDATE scanning_devices SET
    surface = CASE (SELECT device_role FROM scanners WHERE id = scanner_id) WHEN 'customer' THEN 'customer' ELSE 'desk' END,
    effective_surface = CASE (SELECT device_role FROM scanners WHERE id = scanner_id) WHEN 'customer' THEN 'customer' ELSE 'desk' END
  WHERE scanner_id IN (SELECT id FROM scanners WHERE device_role IN ('customer', 'monitor'))
    AND (surface, effective_surface) <> (
      CASE (SELECT device_role FROM scanners WHERE id = scanner_id) WHEN 'customer' THEN 'customer' ELSE 'desk' END,
      CASE (SELECT device_role FROM scanners WHERE id = scanner_id) WHEN 'customer' THEN 'customer' ELSE 'desk' END);
