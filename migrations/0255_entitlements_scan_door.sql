-- Door gates (billing E6): scanner rules, approvals, customer screen, custom scan screens and scan history.
-- Literal preset rows, held equal to the registry by a test, and `retention_epochs`: the days a key keeps
-- its rows from a moment on. A row keeps the retention of the epoch it was created in, so a lower plan
-- never deletes older history. No backfill: an org's first epoch comes from its first change or from the scan retention job.
CREATE TABLE retention_epochs (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  days INTEGER NOT NULL CHECK (days > 0),
  from_ms INTEGER NOT NULL CHECK (from_ms >= 0),
  PRIMARY KEY (org_id, key, from_ms)
) WITHOUT ROWID;

INSERT INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'scanning.rules', '"basic"'),
  ('trial', 'scanning.approvals', '0'),
  ('trial', 'scanning.display', '0'),
  ('trial', 'scanning.displayCustom', '0'),
  ('trial', 'scans.retentionDays', '30'),
  ('starter', 'scanning.rules', '"inout"'),
  ('starter', 'scanning.approvals', '0'),
  ('starter', 'scanning.display', '0'),
  ('starter', 'scanning.displayCustom', '0'),
  ('starter', 'scans.retentionDays', '60'),
  ('standard', 'scanning.rules', '"inout"'),
  ('standard', 'scanning.approvals', '1'),
  ('standard', 'scanning.display', '1'),
  ('standard', 'scanning.displayCustom', '0'),
  ('standard', 'scans.retentionDays', '183'),
  ('business', 'scanning.rules', '"capacity"'),
  ('business', 'scanning.approvals', '1'),
  ('business', 'scanning.display', '1'),
  ('business', 'scanning.displayCustom', '1'),
  ('business', 'scans.retentionDays', '396'),
  ('premium', 'scanning.rules', '"capacity"'),
  ('premium', 'scanning.approvals', '1'),
  ('premium', 'scanning.display', '1'),
  ('premium', 'scanning.displayCustom', '1'),
  ('premium', 'scans.retentionDays', '730'),
  ('enterprise', 'scanning.rules', '"capacity"'),
  ('enterprise', 'scanning.approvals', '1'),
  ('enterprise', 'scanning.display', '1'),
  ('enterprise', 'scanning.displayCustom', '1'),
  ('enterprise', 'scans.retentionDays', '1095'),
  ('legacy', 'scanning.rules', '"capacity"'),
  ('legacy', 'scanning.approvals', '1'),
  ('legacy', 'scanning.display', '1'),
  ('legacy', 'scanning.displayCustom', '1'),
  ('legacy', 'scans.retentionDays', 'null'),
  ('developer', 'scanning.rules', '"basic"'),
  ('developer', 'scanning.approvals', '0'),
  ('developer', 'scanning.display', '0'),
  ('developer', 'scanning.displayCustom', '0'),
  ('developer', 'scans.retentionDays', '30');

-- An epoch starts in the statement that changes the value, so a scan written right after a plan move or an
-- override keeps the new days. An org with none gets a first epoch from the start of time with the days its
-- rows had before this migration: its own scan retention, else the platform default (396), never less than
-- the plan value. Epoch time is the write's `updated_at`. An override removed by hand has none and takes the
-- clock (runtime only: a trigger has no injected clock); an expired one takes its expiry.
-- Literals (30, 1095, 396) equal DATA_CLASSES.scans floor, platformMax and platformDefault: a test holds them.
CREATE TRIGGER org_entitlements_scan_epoch_preset AFTER UPDATE OF preset ON org_entitlements
WHEN NEW.preset IS NOT OLD.preset
BEGIN
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', MIN(1095, MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE scope = 'org:' || NEW.org_id AND key = 'retention.scansDays' AND json_type(value) = 'integer'), 396), CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END)), 0 FROM (SELECT COALESCE((SELECT value FROM org_entitlement_overrides WHERE org_id = NEW.org_id AND key = 'scans.retentionDays' AND (expires_at IS NULL OR expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))), (SELECT value FROM entitlement_presets WHERE preset = OLD.preset AND key = 'scans.retentionDays')) AS v) s
  WHERE CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays');
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END, MAX(NEW.updated_at, COALESCE((SELECT MAX(e.from_ms) FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays'), 0) + 1) FROM org_entitlement_values v
  WHERE v.org_id = NEW.org_id AND v.key = 'scans.retentionDays' AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT NULL
    AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT (SELECT e.days FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays' ORDER BY e.from_ms DESC LIMIT 1);
END;
CREATE TRIGGER org_entitlement_overrides_scan_epoch_insert AFTER INSERT ON org_entitlement_overrides
WHEN NEW.key = 'scans.retentionDays'
BEGIN
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', MIN(1095, MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE scope = 'org:' || NEW.org_id AND key = 'retention.scansDays' AND json_type(value) = 'integer'), 396), CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END)), 0 FROM (SELECT (SELECT value FROM entitlement_presets WHERE preset = (SELECT preset FROM org_entitlements WHERE org_id = NEW.org_id) AND key = 'scans.retentionDays') AS v) s
  WHERE CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays');
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END, MAX(NEW.updated_at, COALESCE((SELECT MAX(e.from_ms) FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays'), 0) + 1) FROM org_entitlement_values v
  WHERE v.org_id = NEW.org_id AND v.key = 'scans.retentionDays' AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT NULL
    AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT (SELECT e.days FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays' ORDER BY e.from_ms DESC LIMIT 1);
END;
CREATE TRIGGER org_entitlement_overrides_scan_epoch_update AFTER UPDATE OF value ON org_entitlement_overrides
WHEN NEW.key = 'scans.retentionDays'
BEGIN
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', MIN(1095, MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE scope = 'org:' || NEW.org_id AND key = 'retention.scansDays' AND json_type(value) = 'integer'), 396), CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END)), 0 FROM (SELECT OLD.value AS v) s
  WHERE CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays');
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END, MAX(NEW.updated_at, COALESCE((SELECT MAX(e.from_ms) FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays'), 0) + 1) FROM org_entitlement_values v
  WHERE v.org_id = NEW.org_id AND v.key = 'scans.retentionDays' AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT NULL
    AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT (SELECT e.days FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays' ORDER BY e.from_ms DESC LIMIT 1);
END;
CREATE TRIGGER org_entitlement_overrides_scan_epoch_delete AFTER DELETE ON org_entitlement_overrides
WHEN OLD.key = 'scans.retentionDays'
BEGIN
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT OLD.org_id, 'scans.retentionDays', MIN(1095, MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE scope = 'org:' || OLD.org_id AND key = 'retention.scansDays' AND json_type(value) = 'integer'), 396), CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END)), 0 FROM (SELECT OLD.value AS v) s
  WHERE CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays');
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT OLD.org_id, 'scans.retentionDays', CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END, MAX(CASE WHEN OLD.expires_at IS NOT NULL AND OLD.expires_at <= CAST(unixepoch('subsec') * 1000 AS INTEGER) THEN OLD.expires_at ELSE CAST(unixepoch('subsec') * 1000 AS INTEGER) END, COALESCE((SELECT MAX(e.from_ms) FROM retention_epochs e WHERE e.org_id = OLD.org_id AND e.key = 'scans.retentionDays'), 0) + 1) FROM org_entitlement_values v
  WHERE v.org_id = OLD.org_id AND v.key = 'scans.retentionDays' AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT NULL
    AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT (SELECT e.days FROM retention_epochs e WHERE e.org_id = OLD.org_id AND e.key = 'scans.retentionDays' ORDER BY e.from_ms DESC LIMIT 1);
END;
