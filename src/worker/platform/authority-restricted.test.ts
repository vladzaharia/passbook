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

const STATEMENT_BATCH = [
  'org.billing.close',
  'platform.billing.close',
  'org.billing.purchase',
  'platform.billing.plan_set',
  'org.billing.event_pass',
  'platform.billing.event_pass_start',
];

const ACTORS = [
  'platform.billing.statement_review',
  'platform.billing.statement_issue',
  'platform.billing.statement_collect',
];
const APPLY = 'platform.job.billing_inbound_apply';
const RETENTION = 'org.job.billing_money_retention';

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
        'platform.job.catalog_publish',
        'org.job.billing.projection',
      ],
      org_entitlement_overrides: [
        'platform.org.entitlements_set',
        'org.job.entitlement_expiry',
        'platform.job.catalog_publish',
      ],
      org_entitlement_grants: [
        'org.job.billing.projection',
        'platform.org.entitlements_set',
        'org.job.entitlement_expiry',
        'org.job.catalog_notice',
        'platform.job.catalog_publish',
      ],
      entitlement_value_ranks: [],
      entitlement_preset_meta: [
        'platform.entitlement_preset.update',
        'platform.job.catalog_publish',
      ],
      entitlement_presets: ['platform.entitlement_preset.update', 'platform.job.catalog_publish'],
      catalog_publish_runs: ['platform.catalog.publish', 'platform.job.catalog_publish'],
      ...Object.fromEntries(
        CATALOG_TABLES.map((t) => [t, ['platform.catalog.save', 'platform.catalog.publish']]),
      ),
      billing_accounts: [
        ...CREATE,
        'platform.billing.plan_set',
        'platform.billing.overlay_accept',
        ...BILLING_CHANGE,
        'org.billing.purchase',
      ],
      billing_subscriptions: [
        ...CREATE,
        'platform.billing.plan_set',
        'platform.billing.overlay_accept',
        ...BILLING_CHANGE,
        'org.job.billing_period',
      ],
      catalog_overlays: ['platform.billing.overlay_accept'],
      billing_quotes: [
        'platform.billing.quote_save',
        'platform.billing.quote_status',
        'platform.billing.overlay_accept',
      ],
      billing_purchases: [
        'org.billing.purchase',
        'platform.billing.overlay_accept',
        ...BILLING_CHANGE,
      ],
      billing_overage: ['org.job.billing.overage', 'org.billing.overage_cap'],
      billing_overage_alerts: ['org.job.billing.overage'],
      billing_linkage_findings: ['platform.billing.linkage_decide', 'platform.job.billing_linkage'],
      billing_credits: [
        'platform.billing.credit',
        'org.job.billing_money_retention',
        'org.job.billing_period',
        'platform.billing.statement_review',
        'platform.billing.statement_issue',
        'platform.billing.credit_revoke',
      ],
      billing_periods: ['org.job.billing_period', 'org.billing.close', 'platform.billing.close'],
      billing_statements: [
        'org.job.billing_period',
        'org.job.billing_money_retention',
        ...STATEMENT_BATCH,
        ...ACTORS,
        APPLY,
      ],
      billing_statement_lines: [
        'org.job.billing_period',
        'org.job.billing_money_retention',
        ...STATEMENT_BATCH,
        ACTORS[0],
        ACTORS[1],
      ],
      billing_credit_applications: ['org.job.billing_period', ACTORS[0], ACTORS[1], RETENTION],
      billing_statement_actions: ['org.job.billing_period', ...ACTORS, APPLY, RETENTION],
      billing_invoices: [ACTORS[2], APPLY, RETENTION],
      billing_payments: [ACTORS[2], APPLY, RETENTION],
      billing_provider_refs: ['platform.job.billing_outbox', APPLY, ACTORS[2]],
      billing_outbox: [
        'org.billing.close',
        'platform.billing.close',
        'platform.job.billing_outbox',
        ACTORS[1],
      ],
      billing_inbound_events: ['platform.job.billing_inbound_ingest', APPLY, ACTORS[2]],
      event_passes: ['org.billing.event_pass', 'platform.billing.event_pass_start'],
      event_pass_bindings: ['org.billing.event_pass'],
      nfc_tag_keysets: KEYSET,
      nfc_tag_keys: KEYSET,
    });
    expect(INSERT_ONLY_PURPOSES).toEqual({
      billing_accounts: CREATE,
      billing_subscriptions: CREATE,
      billing_credits: ['platform.billing.credit'],
      billing_statements: STATEMENT_BATCH,
      billing_statement_lines: STATEMENT_BATCH,
      billing_outbox: ['org.billing.close', 'platform.billing.close', ACTORS[1]],
      billing_inbound_events: ['platform.job.billing_inbound_ingest', ACTORS[2]],
      billing_statement_actions: ['org.job.billing_period', ...ACTORS, APPLY],
      billing_invoices: [ACTORS[2], APPLY],
      billing_payments: [ACTORS[2], APPLY],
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
