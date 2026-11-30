-- `messages.scheduled` (scheduled broadcasts) and `messages.rules` (active automatic messages per org and
-- mode), plan Appendix A. Literal rows per preset, held equal to the registry by a test.
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'messages.scheduled', '0'),
  ('starter', 'messages.scheduled', '1'),
  ('standard', 'messages.scheduled', '1'),
  ('business', 'messages.scheduled', '1'),
  ('premium', 'messages.scheduled', '1'),
  ('enterprise', 'messages.scheduled', '1'),
  ('legacy', 'messages.scheduled', '1'),
  ('developer', 'messages.scheduled', '0'),
  ('trial', 'messages.rules', '0'),
  ('starter', 'messages.rules', '3'),
  ('standard', 'messages.rules', '10'),
  ('business', 'messages.rules', '25'),
  ('premium', 'messages.rules', '50'),
  ('enterprise', 'messages.rules', 'null'),
  ('legacy', 'messages.rules', 'null'),
  ('developer', 'messages.rules', '0');
