-- Foreign-key child columns without a leading index (test/migrations.test.ts, "indexes every foreign key child column").
CREATE INDEX IF NOT EXISTS connection_ops_org ON connection_ops (org_id);
CREATE INDEX IF NOT EXISTS catalog_addons_included_from ON catalog_addons (version, included_from);
CREATE INDEX IF NOT EXISTS catalog_addon_plans_plan ON catalog_addon_plans (version, plan);
CREATE INDEX IF NOT EXISTS billing_subscriptions_previous ON billing_subscriptions (previous_id);
CREATE INDEX IF NOT EXISTS billing_subscriptions_catalog ON billing_subscriptions (catalog_version);
CREATE INDEX IF NOT EXISTS billing_purchases_catalog ON billing_purchases (catalog_version);
