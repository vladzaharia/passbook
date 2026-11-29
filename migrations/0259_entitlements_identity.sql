-- Identity gates: `identity.managed` becomes a limit (managed identities held), Appendix A. Literal values,
-- held equal to src/shared/contracts/entitlements/area-identity.ts. `identity.own` is unchanged.
UPDATE entitlement_presets SET value = '0'
  WHERE key = 'identity.managed' AND preset IN ('trial', 'starter', 'standard', 'business', 'developer');
UPDATE entitlement_presets SET value = '3' WHERE key = 'identity.managed' AND preset = 'premium';
UPDATE entitlement_presets SET value = 'null'
  WHERE key = 'identity.managed' AND preset IN ('enterprise', 'legacy');
