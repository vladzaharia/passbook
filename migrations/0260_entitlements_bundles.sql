-- `bundles` (pass bundles), plan Appendix A. Literal rows per preset, held equal to the registry by a test.
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'bundles', '0'),
  ('starter', 'bundles', '0'),
  ('standard', 'bundles', '1'),
  ('business', 'bundles', '1'),
  ('premium', 'bundles', '1'),
  ('enterprise', 'bundles', '1'),
  ('legacy', 'bundles', '1'),
  ('developer', 'bundles', '0');
