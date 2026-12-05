-- brand.liveCode: LiveCode in the org's colours, Backstage and up; the registry holds the same values (held equal by a test).
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'brand.liveCode', '0'),
  ('starter', 'brand.liveCode', '0'),
  ('standard', 'brand.liveCode', '0'),
  ('business', 'brand.liveCode', '1'),
  ('premium', 'brand.liveCode', '1'),
  ('enterprise', 'brand.liveCode', '1'),
  ('legacy', 'brand.liveCode', '1'),
  ('developer', 'brand.liveCode', '0'),
  ('personal', 'brand.liveCode', '0');
INSERT OR IGNORE INTO entitlement_value_ranks (key, value, rank) VALUES
  ('brand.liveCode', '0', 0),
  ('brand.liveCode', '1', 1);
