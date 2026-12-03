/**
 * New migrations numbered below the base ref's highest in their folder. D1 applies unapplied migrations in file-name
 * order, so such a file runs after the higher ones on production but before them in a fresh DB. An entry needs a
 * second reviewer and a reason that shows the file is order-independent: new tables, indexes or nullable columns only;
 * no trigger, view or CHECK rewrite; no table rebuild.
 */
export interface MigrationOrderAllowance {
  reason: string;
}

export const MIGRATION_ORDER_ALLOWLIST: Readonly<Record<string, MigrationOrderAllowance>> = {};
