/** A tag is unavailable once recorded in custody, including quarantine or retirement. */
export const STOCK_ELIGIBILITY = `(
  t.mode = 'test' AND t.system = 'uid' AND t.status = 'active' AND t.lost_at IS NULL AND b.id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM carrier_environments e WHERE e.org_id = t.org_id AND e.mode = t.mode AND e.tag_id = t.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM carriers c WHERE c.org_id = t.org_id AND c.mode = t.mode AND c.inventory_ref = t.tag_ref
  )
) AS can_register_stock, `;
