/** Catalog (0265): global and platform-written; drafts only, a published version is immutable by trigger. */
export const CATALOG_TABLES: Readonly<
  Record<string, { org: null; platform: { columns: string[] } }>
> = {
  catalog_versions: { org: null, platform: { columns: ['doc_json', 'status', 'published_at'] } },
  catalog_plans: {
    org: null,
    platform: {
      columns: [
        'name',
        'rank',
        'monthly_minor',
        'annual_minor',
        'sellable',
        'quoted',
        'billable',
        'quote_floor_minor',
        'icon_key',
      ],
    },
  },
  catalog_plan_values: { org: null, platform: { columns: ['value'] } },
  catalog_meters: {
    org: null,
    platform: { columns: ['kind', 'included', 'block_size', 'block_minor'] },
  },
  catalog_addons: {
    org: null,
    platform: {
      columns: [
        'ord',
        'name',
        'kind',
        'grants',
        'included_from',
        'requires',
        'discountable',
        'sellable',
        'listed',
        'per_unit',
        'icon_key',
      ],
    },
  },
  catalog_addon_plans: { org: null, platform: { columns: ['price_minor'] } },
  catalog_event_passes: {
    org: null,
    platform: {
      columns: [
        'ord',
        'price_minor',
        'attendees',
        'scanners',
        'staff',
        'emails',
        'extra_per_100_minor',
      ],
    },
  },
  catalog_rows: {
    org: null,
    platform: { columns: ['group_id', 'label', 'icon_key', 'cells', 'listed'] },
  },
  catalog_switches: { org: null, platform: { columns: ['value'] } },
};
