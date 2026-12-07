/** The column order `addOrgEntitlements` writes per table; the sink binds by position, so a drift must stop here. */
export const ENTITLEMENT_COLUMNS: Record<string, readonly string[]> = {
  org_entitlements: ['org_id', 'preset', 'updated_at'],
  billing_accounts: ['org_id', 'payer_org_id', 'billable', 'created_at', 'updated_at'],
  billing_subscriptions: [
    'id',
    'org_id',
    'catalog_version',
    'plan_id',
    'interval',
    'status',
    'starts_at',
    'change_kind',
  ],
};

/** A programming-error invariant: values bind by position, so any other table or column order throws. */
export function assertEntitlementColumns(table: string, columns: readonly string[]): void {
  const pinned = ENTITLEMENT_COLUMNS[table];
  if (!pinned || pinned.join() !== columns.join())
    throw new Error(`addOrgEntitlements changed its ${table} columns: ${columns.join()}`);
}
