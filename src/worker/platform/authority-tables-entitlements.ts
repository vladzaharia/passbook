import type { TableScope } from './authority-tables.ts';

/** Entitlement overrides, grants, ranks and presets. */
export const ENTITLEMENT_TABLES: Readonly<Record<string, TableScope>> = {
  org_entitlement_overrides: { org: 'org_id', conflict: ['org_id', 'key'] },
  // Grants (0270): written only by the billing projection, one purchase's rows at a time.
  org_entitlement_grants: { org: 'org_id', conflict: ['org_id', 'key', 'source', 'source_id'] },
  // Seeded from the registry by the migration; restricted with no purpose, so nothing writes it.
  entitlement_value_ranks: { org: null, platform: { rows: true, columns: ['rank'] } },
  entitlement_preset_meta: {
    org: null,
    platform: {
      columns: ['label', 'is_plan', 'revision', 'updated_at', 'updated_by', 'previous_values'],
    },
  },
  entitlement_presets: { org: null, platform: { columns: ['value'] } },
};
