-- passes.rolling plan values in published catalog version 1 (same values as the 0468 presets). Only adds rows:
-- the insert trigger is dropped for these statements and recreated unchanged.
DROP TRIGGER catalog_plan_values_immutable_insert;
INSERT OR IGNORE INTO catalog_plan_values (version, plan, key, value) VALUES
  (1, 'trial', 'passes.rolling', '0'),
  (1, 'starter', 'passes.rolling', '0'),
  (1, 'standard', 'passes.rolling', '1'),
  (1, 'business', 'passes.rolling', '1'),
  (1, 'premium', 'passes.rolling', '1'),
  (1, 'enterprise', 'passes.rolling', '1'),
  (1, 'legacy', 'passes.rolling', '1'),
  (1, 'developer', 'passes.rolling', '0');
CREATE TRIGGER catalog_plan_values_immutable_insert BEFORE INSERT ON catalog_plan_values WHEN (SELECT status FROM catalog_versions WHERE version = NEW.version) = 'published'
BEGIN SELECT RAISE(ABORT, 'published catalog versions are immutable'); END;
