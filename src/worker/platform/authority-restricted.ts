import { billingAccountsRestricted } from './authority-restricted/billing-accounts.ts';
import { billingCatalogRestricted } from './authority-restricted/billing-catalog.ts';
import { billingLinkageRestricted } from './authority-restricted/billing-linkage.ts';
import { billingOverageRestricted } from './authority-restricted/billing-overage.ts';
import { billingOverlaysRestricted } from './authority-restricted/billing-overlays.ts';
import { billingProjectionRestricted } from './authority-restricted/billing-projection.ts';
import { billingProviderRestricted } from './authority-restricted/billing-provider.ts';
import { billingPurchasesRestricted } from './authority-restricted/billing-purchases.ts';
import { billingQuotesRestricted } from './authority-restricted/billing-quotes.ts';
import { entitlementsRestricted } from './authority-restricted/entitlements.ts';
import { nfcRestricted } from './authority-restricted/nfc.ts';
import type { RestrictedEntries } from './authority-restricted/types.ts';
import { walletRestricted } from './authority-restricted/wallet.ts';

/** One line per area file; a new package appends its own. */
const AREAS: readonly RestrictedEntries[] = [
  walletRestricted,
  entitlementsRestricted,
  nfcRestricted,
  billingCatalogRestricted,
  billingAccountsRestricted,
  billingOverlaysRestricted,
  billingProjectionRestricted,
  billingPurchasesRestricted,
  billingOverageRestricted,
  billingLinkageRestricted,
  billingQuotesRestricted,
  billingProviderRestricted,
];

function assemble(pick: 'restricted' | 'insertOnly'): Readonly<Record<string, readonly string[]>> {
  const out: Record<string, string[]> = {};
  for (const area of AREAS)
    for (const [table, purposes] of Object.entries(area[pick] ?? {}))
      out[table] = [...(out[table] ?? []), ...purposes];
  return out;
}

/**
 * Guarded tables only the listed purposes may write, whatever the principal or the grant's `tables`. The
 * credential check job is the one writer of a check: no org_mode or platform.wallet.* grant inserts one.
 */
export const RESTRICTED_TABLES = assemble('restricted');

/** Restricted purposes that may only insert into a table (no update, delete or upsert). */
export const INSERT_ONLY_PURPOSES = assemble('insertOnly');

/** Columns only the listed purposes may set when they change a row (table -> column -> purposes). */
export const RESTRICTED_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = Object.fromEntries(AREAS.flatMap((a) => Object.entries(a.columns ?? {})));

/** Why `purpose` may not set one of `columns` on `table` in an update or upsert, or null. Inserts stay with the triggers. */
export function restrictedColumnRefusal(
  table: string,
  purpose: string,
  columns: readonly string[],
): string | null {
  const rules = RESTRICTED_COLUMNS[table.toLowerCase()];
  if (!rules) return null;
  for (const column of columns) {
    const only = rules[column];
    if (only && !only.includes(purpose))
      return `${table}.${column} is set only by ${only.join(' or ')}.`;
  }
  return null;
}
