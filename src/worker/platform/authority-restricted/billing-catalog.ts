import type { RestrictedEntries } from './types.ts';

/** The catalog editor and the publish step (C4 and later). Version 1 comes from migration 0265, not a purpose. */
export const CATALOG_PURPOSES = ['platform.catalog.save', 'platform.catalog.publish'] as const;

export const CATALOG_TABLES = [
  'catalog_versions',
  'catalog_plans',
  'catalog_plan_values',
  'catalog_meters',
  'catalog_addons',
  'catalog_addon_plans',
  'catalog_event_passes',
  'catalog_rows',
  'catalog_switches',
] as const;

/** Platform-only and global: no org writes a catalog row, and a published version never changes (trigger, 0265). */
export const billingCatalogRestricted: RestrictedEntries = {
  restricted: Object.fromEntries(CATALOG_TABLES.map((t) => [t, CATALOG_PURPOSES])),
};
