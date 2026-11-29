-- `ai.credits`: pass assistant credits a month (1 credit = US$0.01 of model cost). Finite on every preset.
-- Literal rows per preset, held equal to the registry in src/shared/contracts/entitlements/area-ai.ts.
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'ai.credits', '40'),
  ('starter', 'ai.credits', '150'),
  ('standard', 'ai.credits', '400'),
  ('business', 'ai.credits', '1000'),
  ('premium', 'ai.credits', '2000'),
  ('enterprise', 'ai.credits', '3000'),
  ('legacy', 'ai.credits', '1000'),
  ('developer', 'ai.credits', '100');
