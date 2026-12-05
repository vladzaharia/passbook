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

/** Platform-only and global: no org writes a catalog row, and a published version never changes (trigger, 0265). The publish job (C4b): moves presets and orgs, writes notice grants, and keeps its run row. */
export const CATALOG_PUBLISH_JOB_PURPOSE = 'platform.job.catalog_publish';
export const CATALOG_NOTICE_PURPOSE = 'org.job.catalog_notice';

/** A save may edit a draft's document; only the publish step sets the status that makes it live. */
const PUBLISH_ONLY = ['platform.catalog.publish', CATALOG_PUBLISH_JOB_PURPOSE] as const;

export const billingCatalogRestricted: RestrictedEntries = {
  columns: { catalog_versions: { status: PUBLISH_ONLY, published_at: PUBLISH_ONLY } },
  restricted: {
    ...Object.fromEntries(CATALOG_TABLES.map((t) => [t, CATALOG_PURPOSES])),
    // The hold's due job publishes the draft it held.
    catalog_versions: [...CATALOG_PURPOSES, CATALOG_PUBLISH_JOB_PURPOSE],
    catalog_publish_holds: ['platform.catalog.publish', CATALOG_PUBLISH_JOB_PURPOSE],
    catalog_publish_runs: ['platform.catalog.publish', CATALOG_PUBLISH_JOB_PURPOSE],
  },
};
