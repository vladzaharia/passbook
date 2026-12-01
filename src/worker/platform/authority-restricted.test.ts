import { describe, expect, it } from 'vitest';
import { CATALOG_TABLES } from './authority-restricted/billing-catalog.ts';
import { INSERT_ONLY_PURPOSES, RESTRICTED_TABLES } from './authority-restricted.ts';
import { GUARDED_TABLES } from './authority-tables.ts';

const KEYSET = ['create', 'rotate', 'retire_key', 'revoke_key', 'disable'].map(
  (p) => `org_mode.nfc.keyset.${p}`,
);

const CREATE = [
  'platform.org.create',
  'platform.org.personal',
  'platform.org.create_admin',
  'platform.job.template_sync',
  'platform.job.developer_sandbox.create',
];

const BILLING_CHANGE = ['org.billing.plan_change', 'org.billing.close', 'platform.billing.close'];

describe('assembled restricted tables', () => {
  it('match the lists before the split', () => {
    expect(RESTRICTED_TABLES).toEqual({
      wallet_credential_checks: ['platform.job.wallet.credential_check'],
      org_entitlements: [
        'platform.org.create',
        'platform.org.personal',
        'platform.org.create_admin',
        'platform.job.template_sync',
        'platform.job.developer_sandbox.create',
        'platform.org.entitlements_set',
        'org.job.entitlement_expiry',
        'org.job.billing.projection',
      ],
      org_entitlement_overrides: ['platform.org.entitlements_set', 'org.job.entitlement_expiry'],
      org_entitlement_grants: [
        'org.job.billing.projection',
        'platform.org.entitlements_set',
        'org.job.entitlement_expiry',
      ],
      entitlement_value_ranks: [],
      entitlement_preset_meta: ['platform.entitlement_preset.update'],
      entitlement_presets: ['platform.entitlement_preset.update'],
      ...Object.fromEntries(
        CATALOG_TABLES.map((t) => [t, ['platform.catalog.save', 'platform.catalog.publish']]),
      ),
      billing_accounts: [...CREATE, 'platform.billing.plan_set', ...BILLING_CHANGE],
      billing_subscriptions: [...CREATE, 'platform.billing.plan_set', ...BILLING_CHANGE],
      billing_purchases: ['platform.billing.purchase', 'org.billing.purchase', ...BILLING_CHANGE],
      event_passes: ['org.billing.event_pass', 'platform.billing.event_pass_start'],
      event_pass_bindings: ['org.billing.event_pass'],
      nfc_tag_keysets: KEYSET,
      nfc_tag_keys: KEYSET,
    });
    expect(INSERT_ONLY_PURPOSES).toEqual({
      billing_accounts: CREATE,
      billing_subscriptions: CREATE,
      org_entitlements: [
        'platform.job.template_sync',
        'platform.job.developer_sandbox.create',
        'platform.org.create',
        'platform.org.personal',
        'platform.org.create_admin',
      ],
    });
  });
});

describe('platform tables that take inserts and deletes', () => {
  it('are all restricted to named purposes', () => {
    for (const [table, t] of Object.entries(GUARDED_TABLES))
      if (t.platform?.rows) expect(RESTRICTED_TABLES[table], table).toBeDefined();
  });
});
