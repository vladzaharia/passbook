-- The Personal plan: the preset of personal orgs (personal_user_id set), unbilled and never sold. It belongs to
-- personal orgs and they take no other, as the developer preset belongs to developer orgs (0156). Every
-- existing personal org moves from Unlimited (legacy) to it and its entitlement overrides are dropped; its
-- grants (packs) and everything else are kept. Values are held equal to src/shared/contracts/entitlements/area-*.ts.
INSERT INTO entitlement_preset_meta (preset, label, is_plan, revision, updated_at) VALUES
  ('personal', 'Personal', 0, 1, 1796318226000);

INSERT INTO entitlement_presets (preset, key, value) VALUES
('personal', 'templates', '25'),
  ('personal', 'templates.uploads', '1'),
  ('personal', 'templates.stylesBlocked', '[]'),
  ('personal', 'wallet.google', '1'),
  ('personal', 'wallet.samsung', '1'),
  ('personal', 'email.perDay', '1700'),
  ('personal', 'brand.mark', '"quiet"'),
  ('personal', 'domains', '0'),
  ('personal', 'audit.retentionDays', '365'),
  ('personal', 'audit.export', '0'),
  ('personal', 'reports.full', '0'),
  ('personal', 'print', '1'),
  ('personal', 'passes.locations', '1'),
  ('personal', 'passes.beacons', '0'),
  ('personal', 'join.perDay', '150'),
  ('personal', 'passes.changesPerDay', '8'),
  ('personal', 'passes.live', '1000'),
  ('personal', 'passes.test', '100'),
  ('personal', 'passes.issuedPerMonth', '500'),
  ('personal', 'email.perMonth', '500'),
  ('personal', 'passes.issuePaused', '0'),
  ('personal', 'messages.perDay', '10'),
  ('personal', 'messages.scheduled', '1'),
  ('personal', 'messages.rules', '3'),
  ('personal', 'scanning.devices', '2'),
  ('personal', 'scanning.staff', '2'),
  ('personal', 'scanning.zones', '3'),
  ('personal', 'scanning.desk', '0'),
  ('personal', 'scanning.selfCheckIn', '0'),
  ('personal', 'scanning.kioskWalkIn', '0'),
  ('personal', 'scanning.rules', '"inout"'),
  ('personal', 'scanning.approvals', '0'),
  ('personal', 'scanning.display', '0'),
  ('personal', 'scanning.displayCustom', '0'),
  ('personal', 'scans.retentionDays', '60'),
  ('personal', 'nfc', '"basic"'),
  ('personal', 'nfc.tags', '100'),
  ('personal', 'nfc.lending', '0'),
  ('personal', 'nfc.wallet', '0'),
  ('personal', 'members', '1'),
  ('personal', 'members.developers', '0'),
  ('personal', 'roles.advanced', '0'),
  ('personal', 'api', '"full"'),
  ('personal', 'api.rateTier', '"t600"'),
  ('personal', 'api.orgRate', '"t1200"'),
  ('personal', 'api.keys', '3'),
  ('personal', 'api.ipAllow', '0'),
  ('personal', 'webhooks', '1'),
  ('personal', 'webhooks.endpoints', '2'),
  ('personal', 'identity.own', '0'),
  ('personal', 'identity.managed', '0'),
  ('personal', 'bundles', '1'),
  ('personal', 'connections', '2'),
  ('personal', 'connectors', '["csv-url","file-upload","demo","http-json","webhook-push/*","zapier","shopify/webhook","stripe/*","woocommerce/*","calcom/*","tickettailor/*"]'),
  ('personal', 'ai.credits', '200');

-- The published catalog version 1 lists every preset as a plan; its insert triggers are lifted for this one
-- unbilled row and put back as 0265 made them.
DROP TRIGGER catalog_plans_immutable_insert;
DROP TRIGGER catalog_plan_values_immutable_insert;

INSERT INTO catalog_plans (version, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key) VALUES
  (1, 'personal', 'Personal', NULL, NULL, NULL, 0, 0, 0, NULL, 'personal');

INSERT INTO catalog_plan_values (version, plan, key, value) VALUES
(1, 'personal', 'templates', '25'),
  (1, 'personal', 'templates.uploads', '1'),
  (1, 'personal', 'templates.stylesBlocked', '[]'),
  (1, 'personal', 'wallet.google', '1'),
  (1, 'personal', 'wallet.samsung', '1'),
  (1, 'personal', 'email.perDay', '1700'),
  (1, 'personal', 'brand.mark', '"quiet"'),
  (1, 'personal', 'domains', '0'),
  (1, 'personal', 'audit.retentionDays', '365'),
  (1, 'personal', 'audit.export', '0'),
  (1, 'personal', 'reports.full', '0'),
  (1, 'personal', 'print', '1'),
  (1, 'personal', 'passes.locations', '1'),
  (1, 'personal', 'passes.beacons', '0'),
  (1, 'personal', 'join.perDay', '150'),
  (1, 'personal', 'passes.changesPerDay', '8'),
  (1, 'personal', 'passes.live', '1000'),
  (1, 'personal', 'passes.test', '100'),
  (1, 'personal', 'passes.issuedPerMonth', '500'),
  (1, 'personal', 'email.perMonth', '500'),
  (1, 'personal', 'passes.issuePaused', '0'),
  (1, 'personal', 'messages.perDay', '10'),
  (1, 'personal', 'messages.scheduled', '1'),
  (1, 'personal', 'messages.rules', '3'),
  (1, 'personal', 'scanning.devices', '2'),
  (1, 'personal', 'scanning.staff', '2'),
  (1, 'personal', 'scanning.zones', '3'),
  (1, 'personal', 'scanning.desk', '0'),
  (1, 'personal', 'scanning.selfCheckIn', '0'),
  (1, 'personal', 'scanning.kioskWalkIn', '0'),
  (1, 'personal', 'scanning.rules', '"inout"'),
  (1, 'personal', 'scanning.approvals', '0'),
  (1, 'personal', 'scanning.display', '0'),
  (1, 'personal', 'scanning.displayCustom', '0'),
  (1, 'personal', 'scans.retentionDays', '60'),
  (1, 'personal', 'nfc', '"basic"'),
  (1, 'personal', 'nfc.tags', '100'),
  (1, 'personal', 'nfc.lending', '0'),
  (1, 'personal', 'nfc.wallet', '0'),
  (1, 'personal', 'members', '1'),
  (1, 'personal', 'members.developers', '0'),
  (1, 'personal', 'roles.advanced', '0'),
  (1, 'personal', 'api', '"full"'),
  (1, 'personal', 'api.rateTier', '"t600"'),
  (1, 'personal', 'api.orgRate', '"t1200"'),
  (1, 'personal', 'api.keys', '3'),
  (1, 'personal', 'api.ipAllow', '0'),
  (1, 'personal', 'webhooks', '1'),
  (1, 'personal', 'webhooks.endpoints', '2'),
  (1, 'personal', 'identity.own', '0'),
  (1, 'personal', 'identity.managed', '0'),
  (1, 'personal', 'bundles', '1'),
  (1, 'personal', 'connections', '2'),
  (1, 'personal', 'connectors', '["csv-url","file-upload","demo","http-json","webhook-push/*","zapier","shopify/webhook","stripe/*","woocommerce/*","calcom/*","tickettailor/*"]'),
  (1, 'personal', 'ai.credits', '200');

CREATE TRIGGER catalog_plans_immutable_insert BEFORE INSERT ON catalog_plans WHEN (SELECT status FROM catalog_versions WHERE version = NEW.version) = 'published'
BEGIN SELECT RAISE(ABORT, 'published catalog versions are immutable'); END;
CREATE TRIGGER catalog_plan_values_immutable_insert BEFORE INSERT ON catalog_plan_values WHEN (SELECT status FROM catalog_versions WHERE version = NEW.version) = 'published'
BEGIN SELECT RAISE(ABORT, 'published catalog versions are immutable'); END;

-- Move the personal orgs the way 0216 moved them to Unlimited: an audit row and the override delete first, while
-- the old preset can still be read, then the preset, a bumped features revision and `preset_revision` 0 so the
-- next apply of Personal re-evaluates the org in full. Standing overrides go with the move; grants (packs) stay.
INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, detail)
  SELECT 1796318226000, e.org_id, 'system', NULL, 'org.entitlements_update', 'org', e.org_id,
    json_object('preset', json_object('from', e.preset, 'to', 'personal'), 'personal', json('true'), 'migration', 'personal_plan')
  FROM org_entitlements e JOIN orgs o ON o.id = e.org_id
  WHERE o.personal_user_id IS NOT NULL AND e.preset <> 'personal';

DELETE FROM org_entitlement_overrides
WHERE org_id IN (
  SELECT e.org_id FROM org_entitlements e JOIN orgs o ON o.id = e.org_id
  WHERE o.personal_user_id IS NOT NULL AND e.preset <> 'personal');

UPDATE billing_subscriptions SET plan_id = 'personal'
WHERE plan_id <> 'personal' AND status IN ('active', 'scheduled')
  AND org_id IN (SELECT id FROM orgs WHERE personal_user_id IS NOT NULL);

UPDATE org_entitlements SET
  preset = 'personal',
  preset_revision = 0,
  revision = revision + 1,
  updated_at = 1796318226000,
  updated_by = NULL
WHERE preset <> 'personal'
  AND org_id IN (SELECT id FROM orgs WHERE personal_user_id IS NOT NULL);

-- The personal preset belongs to personal orgs, and they take no other.
CREATE TRIGGER org_entitlements_personal_preset_insert BEFORE INSERT ON org_entitlements
WHEN (NEW.preset = 'personal') != COALESCE((SELECT o.personal_user_id IS NOT NULL FROM orgs o WHERE o.id = NEW.org_id), 0)
BEGIN SELECT RAISE(ABORT, 'the personal preset is for personal orgs only'); END;
CREATE TRIGGER org_entitlements_personal_preset_update BEFORE UPDATE OF preset ON org_entitlements
WHEN (NEW.preset = 'personal') != COALESCE((SELECT o.personal_user_id IS NOT NULL FROM orgs o WHERE o.id = NEW.org_id), 0)
BEGIN SELECT RAISE(ABORT, 'the personal preset is for personal orgs only'); END;
