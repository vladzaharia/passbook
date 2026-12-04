/** Catalog (0265): global and platform-written; drafts only, a published version is immutable by trigger. */
export const CATALOG_TABLES: Readonly<
  Record<string, { org: null; platform: { columns: string[]; rows: true } }>
> = {
  catalog_versions: {
    org: null,
    platform: { rows: true, columns: ['doc_json', 'status', 'published_at'] },
  },
  catalog_plans: {
    org: null,
    platform: {
      rows: true,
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
  catalog_plan_values: { org: null, platform: { rows: true, columns: ['value'] } },
  catalog_meters: {
    org: null,
    platform: { rows: true, columns: ['kind', 'included', 'block_size', 'block_minor'] },
  },
  catalog_addons: {
    org: null,
    platform: {
      rows: true,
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
  catalog_addon_plans: { org: null, platform: { rows: true, columns: ['price_minor'] } },
  catalog_event_passes: {
    org: null,
    platform: {
      rows: true,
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
    platform: { rows: true, columns: ['group_id', 'label', 'icon_key', 'cells', 'listed'] },
  },
  catalog_switches: { org: null, platform: { rows: true, columns: ['value'] } },
  // Publish runs (0273): the job's place in a version's publish; platform-written.
  catalog_publish_runs: {
    org: null,
    platform: {
      rows: true,
      columns: [
        'status',
        'presets_done',
        'current_preset',
        'orgs_moved',
        'notices',
        'error_code',
        'updated_at',
        'finished_at',
      ],
    },
  },
  // Publish holds (0496): a raising publish waits here; cancel and start are the only edits.
  catalog_publish_holds: {
    org: null,
    platform: { rows: true, columns: ['cancelled_at', 'cancelled_by', 'started_at'] },
  },
};
