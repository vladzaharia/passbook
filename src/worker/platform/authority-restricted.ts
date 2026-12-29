import { AuthorityError } from './authority-error.ts';
import { billingAccountsRestricted } from './authority-restricted/billing-accounts.ts';
import { billingCatalogRestricted } from './authority-restricted/billing-catalog.ts';
import { billingCollectionRestricted } from './authority-restricted/billing-collection.ts';
import { billingLinkageRestricted } from './authority-restricted/billing-linkage.ts';
import { billingOverageRestricted } from './authority-restricted/billing-overage.ts';
import { billingOverlaysRestricted } from './authority-restricted/billing-overlays.ts';
import { billingProjectionRestricted } from './authority-restricted/billing-projection.ts';
import { billingProviderRestricted } from './authority-restricted/billing-provider.ts';
import { billingPurchasesRestricted } from './authority-restricted/billing-purchases.ts';
import { billingQuotesRestricted } from './authority-restricted/billing-quotes.ts';
import { billingStatementsRestricted } from './authority-restricted/billing-statements.ts';
import { entitlementsRestricted } from './authority-restricted/entitlements.ts';
import { nfcRestricted } from './authority-restricted/nfc.ts';
import { profileRestricted } from './authority-restricted/profile.ts';
import { scanTypeChangesRestricted } from './authority-restricted/scan-type-changes.ts';
import { statusRestricted } from './authority-restricted/status.ts';
import type { RestrictedEntries } from './authority-restricted/types.ts';
import { userRolesRestricted } from './authority-restricted/user-roles.ts';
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
  billingStatementsRestricted,
  billingCollectionRestricted,
  profileRestricted,
  scanTypeChangesRestricted,
  statusRestricted,
  userRolesRestricted,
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

/** purpose -> table -> the only columns that purpose may set. */
export const ONLY_COLUMNS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> =
  Object.assign({}, ...AREAS.map((a) => a.onlyColumns ?? {}));

/** Restricted purposes that may only insert into a table (no update, delete or upsert). */
export const INSERT_ONLY_PURPOSES = assemble('insertOnly');

type ColumnRules = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

/** Union of every area's column rules, per table and per column. */
export function mergeColumnRules(areas: readonly RestrictedEntries[]): ColumnRules {
  const out: Record<string, Record<string, string[]>> = {};
  for (const area of areas)
    for (const [table, cols] of Object.entries(area.columns ?? {})) {
      const t = out[table] ?? {};
      out[table] = t;
      for (const [column, purposes] of Object.entries(cols))
        t[column] = [...new Set([...(t[column] ?? []), ...purposes])];
    }
  return out;
}

/** Columns only the listed purposes may set when they change a row (table -> column -> purposes). */
export const RESTRICTED_COLUMNS: ColumnRules = mergeColumnRules(AREAS);

/** Why `purpose` may not set one of `columns` on `table` in an update or upsert, or null. Inserts stay with the triggers. */
export function restrictedColumnRefusal(
  table: string,
  purpose: string,
  columns: readonly string[],
): string | null {
  const only = ONLY_COLUMNS[purpose]?.[table.toLowerCase()];
  if (only) {
    const stray = columns.find((c) => !only.includes(c));
    if (stray) return `${purpose} sets only ${only.join(', ')} of ${table}, not ${stray}.`;
  }
  const rules = RESTRICTED_COLUMNS[table.toLowerCase()];
  if (!rules) return null;
  for (const column of columns) {
    const only = rules[column];
    if (only && !only.includes(purpose))
      return `${table}.${column} is set only by ${only.join(' or ')}.`;
  }
  return null;
}

/** The columns an update sets, checked against `RESTRICTED_COLUMNS`. */
export function updateColumnRefusal(
  table: string,
  purpose: string,
  options: { set?: object; inc?: readonly string[] },
): string | null {
  return restrictedColumnRefusal(table, purpose, [
    ...Object.keys(options.set ?? {}),
    ...(options.inc ?? []),
  ]);
}

/** The columns an upsert's conflict update sets, checked against `RESTRICTED_COLUMNS`. */
export function upsertColumnRefusal(
  table: string,
  purpose: string,
  options: { update?: readonly string[]; copy?: object; set?: object; inc?: readonly string[] },
): string | null {
  return restrictedColumnRefusal(table, purpose, [
    ...(options.update ?? []),
    ...Object.keys(options.copy ?? {}),
    ...Object.keys(options.set ?? {}),
    ...(options.inc ?? []),
  ]);
}

const refuse = (refused: string | null): void => {
  if (refused) throw new AuthorityError('GRANT_SCOPE_OVERRIDE', refused);
};

/** Throws when an update sets a column only another purpose may set (`RESTRICTED_COLUMNS`). */
export const assertUpdateColumns = (...a: Parameters<typeof updateColumnRefusal>): void =>
  refuse(updateColumnRefusal(...a));

/** The same for an upsert's conflict update. */
export const assertUpsertColumns = (...a: Parameters<typeof upsertColumnRefusal>): void =>
  refuse(upsertColumnRefusal(...a));
