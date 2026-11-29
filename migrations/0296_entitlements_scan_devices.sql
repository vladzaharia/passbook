-- Kiosk scan keys (billing E15): self check-in and walk-ins with waivers.
-- Literal preset rows, held equal to the registry by a test. Reads only the presets 0248 creates.
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'scanning.selfCheckIn', '0'),
  ('trial', 'scanning.kioskWalkIn', '0'),
  ('starter', 'scanning.selfCheckIn', '0'),
  ('starter', 'scanning.kioskWalkIn', '0'),
  ('standard', 'scanning.selfCheckIn', '1'),
  ('standard', 'scanning.kioskWalkIn', '0'),
  ('business', 'scanning.selfCheckIn', '1'),
  ('business', 'scanning.kioskWalkIn', '1'),
  ('premium', 'scanning.selfCheckIn', '1'),
  ('premium', 'scanning.kioskWalkIn', '1'),
  ('enterprise', 'scanning.selfCheckIn', '1'),
  ('enterprise', 'scanning.kioskWalkIn', '1'),
  ('legacy', 'scanning.selfCheckIn', '1'),
  ('legacy', 'scanning.kioskWalkIn', '1'),
  ('developer', 'scanning.selfCheckIn', '0'),
  ('developer', 'scanning.kioskWalkIn', '0');
