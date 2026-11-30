-- The grant layer (AD6): what a purchase adds on top of an org's preset and overrides. `org_entitlement_grants`
-- is written only by the billing projection. A limit resolves as the larger of (base + the unexpired `add` deltas) and
-- the unexpired `raise` values, where base is the override else the preset (a null base stays null); a flag or level takes the highest-ranked of the base and
-- the unexpired `raise` values. `held` rows are projected off (an add-on whose `requires` are not met) and never count.
CREATE TABLE org_entitlement_grants (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('add', 'raise')),
  value TEXT NOT NULL CHECK (json_valid(value) AND value = json(value)),
  source TEXT NOT NULL CHECK (source IN ('pack', 'catalog_notice')),
  source_id TEXT NOT NULL,
  expires_at INTEGER,
  held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, key, source, source_id)
);
CREATE INDEX org_entitlement_grants_expiry ON org_entitlement_grants (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX org_entitlement_grants_source ON org_entitlement_grants (source, source_id);
CREATE INDEX billing_purchases_status_starts ON billing_purchases (status, starts_at);

CREATE TRIGGER org_entitlement_grants_fixed BEFORE UPDATE OF org_id, key, source, source_id ON org_entitlement_grants
BEGIN SELECT RAISE(ABORT, 'a grant keeps its org, key and source'); END;

-- Order of the values of a flag or level key, best for the org last (so brand.mark runs full, quiet, none), seeded from
-- the registry through entitlementImpact's ordering (a test holds the two equal). A key with no rows is a limit.
CREATE TABLE entitlement_value_ranks (
  key TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value) AND value = json(value)),
  rank INTEGER NOT NULL,
  PRIMARY KEY (key, value)
);

INSERT INTO entitlement_value_ranks (key, value, rank) VALUES
  ('templates.uploads', '0', 0),
  ('templates.uploads', '1', 1),
  ('wallet.google', '0', 0),
  ('wallet.google', '1', 1),
  ('wallet.samsung', '0', 0),
  ('wallet.samsung', '1', 1),
  ('brand.mark', '"full"', 0),
  ('brand.mark', '"quiet"', 1),
  ('brand.mark', '"none"', 2),
  ('audit.export', '0', 0),
  ('audit.export', '1', 1),
  ('reports.full', '0', 0),
  ('reports.full', '1', 1),
  ('print', '0', 0),
  ('print', '1', 1),
  ('passes.locations', '0', 0),
  ('passes.locations', '1', 1),
  ('passes.beacons', '0', 0),
  ('passes.beacons', '1', 1),
  ('passes.issuePaused', '0', 0),
  ('passes.issuePaused', '1', 1),
  ('messages.scheduled', '0', 0),
  ('messages.scheduled', '1', 1),
  ('scanning.desk', '0', 0),
  ('scanning.desk', '1', 1),
  ('scanning.selfCheckIn', '0', 0),
  ('scanning.selfCheckIn', '1', 1),
  ('scanning.kioskWalkIn', '0', 0),
  ('scanning.kioskWalkIn', '1', 1),
  ('scanning.rules', '"basic"', 0),
  ('scanning.rules', '"inout"', 1),
  ('scanning.rules', '"capacity"', 2),
  ('scanning.approvals', '0', 0),
  ('scanning.approvals', '1', 1),
  ('scanning.display', '0', 0),
  ('scanning.display', '1', 1),
  ('scanning.displayCustom', '0', 0),
  ('scanning.displayCustom', '1', 1),
  ('nfc', '"off"', 0),
  ('nfc', '"basic"', 1),
  ('nfc', '"secure"', 2),
  ('nfc.lending', '0', 0),
  ('nfc.lending', '1', 1),
  ('nfc.wallet', '0', 0),
  ('nfc.wallet', '1', 1),
  ('roles.advanced', '0', 0),
  ('roles.advanced', '1', 1),
  ('api', '"off"', 0),
  ('api', '"read"', 1),
  ('api', '"full"', 2),
  ('api.rateTier', '"t60"', 0),
  ('api.rateTier', '"t120"', 1),
  ('api.rateTier', '"t600"', 2),
  ('api.rateTier', '"t3000"', 3),
  ('api.rateTier', '"t6000"', 4),
  ('api.rateTier', '"t12000"', 5),
  ('api.orgRate', '"t120"', 0),
  ('api.orgRate', '"t240"', 1),
  ('api.orgRate', '"t1200"', 2),
  ('api.orgRate', '"t6000"', 3),
  ('api.orgRate', '"t12000"', 4),
  ('api.ipAllow', '0', 0),
  ('api.ipAllow', '1', 1),
  ('webhooks', '0', 0),
  ('webhooks', '1', 1),
  ('identity.own', '0', 0),
  ('identity.own', '1', 1),
  ('bundles', '0', 0),
  ('bundles', '1', 1);

DROP VIEW org_entitlement_values;
CREATE VIEW org_entitlement_values AS
  WITH base AS (
    SELECT e.org_id, p.key, COALESCE(o.value, p.value) AS value
    FROM org_entitlements e
    JOIN entitlement_presets p ON p.preset = e.preset
    LEFT JOIN org_entitlement_overrides o ON o.org_id = e.org_id AND o.key = p.key
      AND (o.expires_at IS NULL OR o.expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))
  )
  SELECT b.org_id, b.key,
    COALESCE(
      CASE WHEN json_type(b.value) = 'integer' AND NOT EXISTS (SELECT 1 FROM entitlement_value_ranks r WHERE r.key = b.key) THEN
        CAST(MAX(
          CAST(b.value AS INTEGER) + COALESCE((SELECT SUM(CAST(g.value AS INTEGER)) FROM org_entitlement_grants g
            WHERE g.org_id = b.org_id AND g.key = b.key AND g.kind = 'add' AND g.held = 0
              AND (g.expires_at IS NULL OR g.expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))), 0),
          COALESCE((SELECT MAX(CAST(g.value AS INTEGER)) FROM org_entitlement_grants g
            WHERE g.org_id = b.org_id AND g.key = b.key AND g.kind = 'raise' AND g.held = 0
              AND (g.expires_at IS NULL OR g.expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))), CAST(b.value AS INTEGER))
        ) AS TEXT)
      END,
      (SELECT g.value FROM org_entitlement_grants g
       JOIN entitlement_value_ranks gr ON gr.key = g.key AND gr.value = g.value
       WHERE g.org_id = b.org_id AND g.key = b.key AND g.kind = 'raise' AND g.held = 0
         AND (g.expires_at IS NULL OR g.expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))
         AND gr.rank > COALESCE((SELECT r.rank FROM entitlement_value_ranks r WHERE r.key = b.key AND r.value = b.value), -1)
       ORDER BY gr.rank DESC LIMIT 1),
      b.value) AS value
  FROM base b;

-- A grant that changes scans.retentionDays opens a retention epoch like a preset or override change (0255); the
-- projection writes grants before the preset so the epoch reads the grants of the same batch. Audit retention
-- opens its epochs from the minute hook (0258).
CREATE TRIGGER org_entitlement_grants_scan_epoch_insert AFTER INSERT ON org_entitlement_grants
WHEN NEW.key = 'scans.retentionDays'
BEGIN
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', MIN(1095, MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE scope = 'org:' || NEW.org_id AND key = 'retention.scansDays' AND json_type(value) = 'integer'), 396), CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END)), 0
  FROM (SELECT COALESCE((SELECT value FROM org_entitlement_overrides WHERE org_id = NEW.org_id AND key = 'scans.retentionDays' AND (expires_at IS NULL OR expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))), (SELECT p.value FROM entitlement_presets p JOIN org_entitlements e ON e.preset = p.preset WHERE e.org_id = NEW.org_id AND p.key = 'scans.retentionDays')) AS v) s
  WHERE CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays');
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END, MAX(NEW.updated_at, COALESCE((SELECT MAX(e.from_ms) FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays'), 0) + 1)
  FROM org_entitlement_values v
  WHERE v.org_id = NEW.org_id AND v.key = 'scans.retentionDays' AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT NULL
    AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT (SELECT e.days FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays' ORDER BY e.from_ms DESC LIMIT 1);
END;
CREATE TRIGGER org_entitlement_grants_scan_epoch_update AFTER UPDATE OF value, held, expires_at ON org_entitlement_grants
WHEN NEW.key = 'scans.retentionDays'
BEGIN
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', MIN(1095, MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE scope = 'org:' || NEW.org_id AND key = 'retention.scansDays' AND json_type(value) = 'integer'), 396), CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END)), 0
  FROM (SELECT COALESCE((SELECT value FROM org_entitlement_overrides WHERE org_id = NEW.org_id AND key = 'scans.retentionDays' AND (expires_at IS NULL OR expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))), (SELECT p.value FROM entitlement_presets p JOIN org_entitlements e ON e.preset = p.preset WHERE e.org_id = NEW.org_id AND p.key = 'scans.retentionDays')) AS v) s
  WHERE CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays');
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT NEW.org_id, 'scans.retentionDays', CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END, MAX(NEW.updated_at, COALESCE((SELECT MAX(e.from_ms) FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays'), 0) + 1)
  FROM org_entitlement_values v
  WHERE v.org_id = NEW.org_id AND v.key = 'scans.retentionDays' AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT NULL
    AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = NEW.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT (SELECT e.days FROM retention_epochs e WHERE e.org_id = NEW.org_id AND e.key = 'scans.retentionDays' ORDER BY e.from_ms DESC LIMIT 1);
END;
CREATE TRIGGER org_entitlement_grants_scan_epoch_delete AFTER DELETE ON org_entitlement_grants
WHEN OLD.key = 'scans.retentionDays'
BEGIN
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT OLD.org_id, 'scans.retentionDays', MIN(1095, MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE scope = 'org:' || OLD.org_id AND key = 'retention.scansDays' AND json_type(value) = 'integer'), 396), CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END)), 0
  FROM (SELECT COALESCE((SELECT value FROM org_entitlement_overrides WHERE org_id = OLD.org_id AND key = 'scans.retentionDays' AND (expires_at IS NULL OR expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))), (SELECT p.value FROM entitlement_presets p JOIN org_entitlements e ON e.preset = p.preset WHERE e.org_id = OLD.org_id AND p.key = 'scans.retentionDays')) AS v) s
  WHERE CASE json_type(s.v) WHEN 'integer' THEN MAX(30, MIN(CAST(s.v AS INTEGER), 1095)) WHEN 'null' THEN 1095 END IS NOT NULL AND NOT EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays');
  INSERT OR IGNORE INTO retention_epochs (org_id, key, days, from_ms)
  SELECT OLD.org_id, 'scans.retentionDays', CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END, MAX(CAST(unixepoch('subsec') * 1000 AS INTEGER), COALESCE((SELECT MAX(e.from_ms) FROM retention_epochs e WHERE e.org_id = OLD.org_id AND e.key = 'scans.retentionDays'), 0) + 1)
  FROM org_entitlement_values v
  WHERE v.org_id = OLD.org_id AND v.key = 'scans.retentionDays' AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT NULL
    AND CASE json_type(v.value) WHEN 'integer' THEN MAX(30, MIN(CAST(v.value AS INTEGER), 1095)) WHEN 'null' THEN CASE WHEN EXISTS (SELECT 1 FROM retention_epochs x WHERE x.org_id = OLD.org_id AND x.key = 'scans.retentionDays') THEN 1095 END END IS NOT (SELECT e.days FROM retention_epochs e WHERE e.org_id = OLD.org_id AND e.key = 'scans.retentionDays' ORDER BY e.from_ms DESC LIMIT 1);
END;

-- When an admin last set the preset by hand. Only that save writes it; the plan follows a subscription newer than it.
ALTER TABLE org_entitlements ADD COLUMN preset_set_at INTEGER NOT NULL DEFAULT 0;
-- Orgs whose plan is hand-set today keep it: a newer subscription may only move a preset that was not set by hand since.
UPDATE org_entitlements SET preset_set_at = updated_at WHERE preset IS NOT NULL;

-- When the billing projection last failed or skipped the org; the minute hook leaves it alone for an hour.
ALTER TABLE org_entitlements ADD COLUMN projection_failed_at INTEGER;
