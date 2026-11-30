-- Pass feature gates (E3): `passes.locations` and `passes.beacons` take their Appendix A values. Live pass create and
-- template promote check them, with `templates.stylesBlocked` (already seeded). Test is waived on routes that opt in.
INSERT INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'passes.locations', '0'),
  ('trial', 'passes.beacons', '0'),
  ('starter', 'passes.locations', '1'),
  ('starter', 'passes.beacons', '0'),
  ('standard', 'passes.locations', '1'),
  ('standard', 'passes.beacons', '0'),
  ('business', 'passes.locations', '1'),
  ('business', 'passes.beacons', '1'),
  ('premium', 'passes.locations', '1'),
  ('premium', 'passes.beacons', '1'),
  ('enterprise', 'passes.locations', '1'),
  ('enterprise', 'passes.beacons', '1'),
  ('legacy', 'passes.locations', '1'),
  ('legacy', 'passes.beacons', '1'),
  ('developer', 'passes.locations', '0'),
  ('developer', 'passes.beacons', '0');
