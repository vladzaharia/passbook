-- Team and key gates: `roles.advanced` and `api.ipAllow` per plan, Appendix A. Literal rows, held equal to the
-- registry in src/shared/contracts/entitlements/area-team.ts and area-api.ts. `members`, `members.developers`
-- and `api.keys` keep their 0248 values.
INSERT OR IGNORE INTO entitlement_presets (preset, key, value) VALUES
  ('trial', 'roles.advanced', '0'),
  ('starter', 'roles.advanced', '0'),
  ('standard', 'roles.advanced', '0'),
  ('business', 'roles.advanced', '1'),
  ('premium', 'roles.advanced', '1'),
  ('enterprise', 'roles.advanced', '1'),
  ('legacy', 'roles.advanced', '1'),
  ('developer', 'roles.advanced', '0'),
  ('trial', 'api.ipAllow', '0'),
  ('starter', 'api.ipAllow', '0'),
  ('standard', 'api.ipAllow', '0'),
  ('business', 'api.ipAllow', '1'),
  ('premium', 'api.ipAllow', '1'),
  ('enterprise', 'api.ipAllow', '1'),
  ('legacy', 'api.ipAllow', '1'),
  ('developer', 'api.ipAllow', '0');
