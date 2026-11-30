-- API speed by plan (E9). `api.rateTier` becomes t60|t120|t600|t3000|t6000|t12000 and `api.orgRate` is new
-- (t120|t240|t1200|t6000|t12000), plan Appendix A. Rows are literal, one per preset, held equal to the registry by a test.
-- Fixed time, no preset revision bump, as in 0204.
UPDATE entitlement_presets SET value = '"t60"' WHERE key = 'api.rateTier' AND preset = 'trial';
UPDATE entitlement_presets SET value = '"t120"' WHERE key = 'api.rateTier' AND preset = 'starter';
UPDATE entitlement_presets SET value = '"t600"' WHERE key = 'api.rateTier' AND preset IN ('standard', 'developer');
UPDATE entitlement_presets SET value = '"t3000"' WHERE key = 'api.rateTier' AND preset = 'business';
UPDATE entitlement_presets SET value = '"t6000"' WHERE key = 'api.rateTier' AND preset = 'premium';
UPDATE entitlement_presets SET value = '"t12000"' WHERE key = 'api.rateTier' AND preset IN ('enterprise', 'legacy');

INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'api.orgRate', '"t120"'),
  ('starter', 'api.orgRate', '"t240"'),
  ('standard', 'api.orgRate', '"t1200"'),
  ('business', 'api.orgRate', '"t6000"'),
  ('premium', 'api.orgRate', '"t12000"'),
  ('enterprise', 'api.orgRate', '"t12000"'),
  ('legacy', 'api.orgRate', '"t12000"'),
  ('developer', 'api.orgRate', '"t1200"');

-- An override of the old levels moves to the nearest tier: 600 -> t600, 3000 -> t3000, 12000 -> t12000.
UPDATE org_entitlement_overrides SET value = '"t600"' WHERE key = 'api.rateTier' AND value = '"standard"';
UPDATE org_entitlement_overrides SET value = '"t3000"' WHERE key = 'api.rateTier' AND value = '"high"';
UPDATE org_entitlement_overrides SET value = '"t12000"' WHERE key = 'api.rateTier' AND value = '"bulk"';

-- A key's own tier: the column's CHECK names the old levels, so the column is replaced, values mapped to the nearest tier.
ALTER TABLE api_keys ADD COLUMN rate_tier_v2 TEXT CHECK (rate_tier_v2 IS NULL OR rate_tier_v2 IN ('t60', 't120', 't600', 't3000', 't6000', 't12000'));
UPDATE api_keys SET rate_tier_v2 = CASE rate_tier WHEN 'standard' THEN 't600' WHEN 'high' THEN 't3000' WHEN 'bulk' THEN 't12000' END WHERE rate_tier IS NOT NULL;
ALTER TABLE api_keys DROP COLUMN rate_tier;
ALTER TABLE api_keys RENAME COLUMN rate_tier_v2 TO rate_tier;
