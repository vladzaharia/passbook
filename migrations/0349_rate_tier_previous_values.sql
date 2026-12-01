-- 0261 mapped the old `api.rateTier` levels in presets and overrides but not in a preset's `previous_values` (0248 left
-- "standard" there), which the entitlement reader rejects and logs as ENTITLEMENT_INVALID. Same mapping as 0261.
UPDATE entitlement_preset_meta
SET previous_values = json_set(previous_values, '$."api.rateTier"',
  CASE json_extract(previous_values, '$."api.rateTier"') WHEN 'standard' THEN 't600' WHEN 'high' THEN 't3000' ELSE 't12000' END)
WHERE json_valid(previous_values) AND json_extract(previous_values, '$."api.rateTier"') IN ('standard', 'high', 'bulk');
