-- Webhook recipes become named connectors (X9). `webhook-push/<recipe>` stays an alias type for one release.
-- Plan values: a `connectors` list item `webhook-push/<recipe>` becomes the named connector's `<type>/webhook`
-- (first position kept, no duplicates); `webhook-push/*`, `webhook-push/custom` and `*` are left as they are.
-- Applies to the live presets, the catalog versions and org overrides.
UPDATE entitlement_presets SET value = (
  SELECT json_group_array(x) FROM (
    SELECT x FROM (
      SELECT CASE j.value
          WHEN 'webhook-push/shopify-orders' THEN 'shopify/webhook'
          WHEN 'webhook-push/shopify-customers' THEN 'shopify/webhook'
          WHEN 'webhook-push/stripe-subscriptions' THEN 'stripe/webhook'
          WHEN 'webhook-push/stripe-payments' THEN 'stripe/webhook'
          WHEN 'webhook-push/calcom-bookings' THEN 'calcom/webhook'
          WHEN 'webhook-push/woocommerce-orders' THEN 'woocommerce/webhook'
          WHEN 'webhook-push/tickettailor-tickets' THEN 'tickettailor/webhook'
          ELSE j.value END AS x, j.key AS k
      FROM json_each(entitlement_presets.value) j)
    GROUP BY x ORDER BY MIN(k)))
WHERE key = 'connectors' AND json_valid(value) AND json_type(value) = 'array'
  AND EXISTS (SELECT 1 FROM json_each(entitlement_presets.value) j WHERE j.value IN (
    'webhook-push/shopify-orders', 'webhook-push/shopify-customers', 'webhook-push/stripe-subscriptions',
    'webhook-push/stripe-payments', 'webhook-push/calcom-bookings', 'webhook-push/woocommerce-orders',
    'webhook-push/tickettailor-tickets'));

UPDATE catalog_plan_values SET value = (
  SELECT json_group_array(x) FROM (
    SELECT x FROM (
      SELECT CASE j.value
          WHEN 'webhook-push/shopify-orders' THEN 'shopify/webhook'
          WHEN 'webhook-push/shopify-customers' THEN 'shopify/webhook'
          WHEN 'webhook-push/stripe-subscriptions' THEN 'stripe/webhook'
          WHEN 'webhook-push/stripe-payments' THEN 'stripe/webhook'
          WHEN 'webhook-push/calcom-bookings' THEN 'calcom/webhook'
          WHEN 'webhook-push/woocommerce-orders' THEN 'woocommerce/webhook'
          WHEN 'webhook-push/tickettailor-tickets' THEN 'tickettailor/webhook'
          ELSE j.value END AS x, j.key AS k
      FROM json_each(catalog_plan_values.value) j)
    GROUP BY x ORDER BY MIN(k)))
WHERE key = 'connectors' AND json_valid(value) AND json_type(value) = 'array'
  AND EXISTS (SELECT 1 FROM json_each(catalog_plan_values.value) j WHERE j.value IN (
    'webhook-push/shopify-orders', 'webhook-push/shopify-customers', 'webhook-push/stripe-subscriptions',
    'webhook-push/stripe-payments', 'webhook-push/calcom-bookings', 'webhook-push/woocommerce-orders',
    'webhook-push/tickettailor-tickets'));

UPDATE org_entitlement_overrides SET value = (
  SELECT json_group_array(x) FROM (
    SELECT x FROM (
      SELECT CASE j.value
          WHEN 'webhook-push/shopify-orders' THEN 'shopify/webhook'
          WHEN 'webhook-push/shopify-customers' THEN 'shopify/webhook'
          WHEN 'webhook-push/stripe-subscriptions' THEN 'stripe/webhook'
          WHEN 'webhook-push/stripe-payments' THEN 'stripe/webhook'
          WHEN 'webhook-push/calcom-bookings' THEN 'calcom/webhook'
          WHEN 'webhook-push/woocommerce-orders' THEN 'woocommerce/webhook'
          WHEN 'webhook-push/tickettailor-tickets' THEN 'tickettailor/webhook'
          ELSE j.value END AS x, j.key AS k
      FROM json_each(org_entitlement_overrides.value) j)
    GROUP BY x ORDER BY MIN(k)))
WHERE key = 'connectors' AND json_valid(value) AND json_type(value) = 'array'
  AND EXISTS (SELECT 1 FROM json_each(org_entitlement_overrides.value) j WHERE j.value IN (
    'webhook-push/shopify-orders', 'webhook-push/shopify-customers', 'webhook-push/stripe-subscriptions',
    'webhook-push/stripe-payments', 'webhook-push/calcom-bookings', 'webhook-push/woocommerce-orders',
    'webhook-push/tickettailor-tickets'));

-- Connections: the type follows the recipe. Config keeps `recipe`, so nothing else changes.
UPDATE connections SET connector_type = CASE json_extract(config, '$.recipe')
    WHEN 'shopify-orders' THEN 'shopify'
    WHEN 'shopify-customers' THEN 'shopify'
    WHEN 'stripe-subscriptions' THEN 'stripe'
    WHEN 'stripe-payments' THEN 'stripe'
    WHEN 'calcom-bookings' THEN 'calcom'
    WHEN 'woocommerce-orders' THEN 'woocommerce'
    WHEN 'tickettailor-tickets' THEN 'tickettailor' END
WHERE connector_type = 'webhook-push' AND json_valid(config) AND json_extract(config, '$.recipe') IN (
  'shopify-orders', 'shopify-customers', 'stripe-subscriptions', 'stripe-payments', 'calcom-bookings',
  'woocommerce-orders', 'tickettailor-tickets');
