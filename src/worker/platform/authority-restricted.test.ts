import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { CATALOG_TABLES } from './authority-restricted/billing-catalog.ts';
import { nfcRestricted } from './authority-restricted/nfc.ts';
import { profileRestricted } from './authority-restricted/profile.ts';
import {
  INSERT_ONLY_PURPOSES,
  mergeColumnRules,
  RESTRICTED_COLUMNS,
  RESTRICTED_TABLES,
  restrictedColumnRefusal,
  updateColumnRefusal,
  upsertColumnRefusal,
} from './authority-restricted.ts';
import { epochColumns, GUARDED_TABLES, ownedColumns } from './authority-tables.ts';
import { all } from './db.ts';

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
  it('pins each credential writer and its insert-only grants independently of assembly', async () => {
    const tables = { ...nfcRestricted.restricted, ...profileRestricted.restricted };
    const lines: string[] = [];
    for (const table of Object.keys(tables).sort()) {
      const inserts = profileRestricted.insertOnly?.[table] ?? [];
      lines.push(table);
      for (const purpose of [...(tables[table] ?? [])].sort()) {
        const kind = inserts.includes(purpose) ? 'insert' : 'write';
        lines.push(`  ${kind} ${purpose}`);
      }
    }
    await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(
      '__snapshots__/credential-purposes.txt',
    );
  });

  it('preserve the original lists and include the NFC and profile additions', () => {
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
      catalog_publish_holds: ['platform.catalog.publish', 'platform.job.catalog_publish'],
      ...Object.fromEntries(
        CATALOG_TABLES.map((t) => [t, ['platform.catalog.save', 'platform.catalog.publish']]),
      ),
      catalog_versions: [
        'platform.catalog.save',
        'platform.catalog.publish',
        'platform.job.catalog_publish',
      ],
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
      ...nfcRestricted.restricted,
      ...profileRestricted.restricted,
      nfc_tag_keysets: KEYSET,
      nfc_tag_keys: KEYSET,
      status_incident_orgs: ['platform.status.incident_open', 'platform.status.incident_edit'],
    });
    expect(INSERT_ONLY_PURPOSES).toEqual({
      ...profileRestricted.insertOnly,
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

describe('restricted columns', () => {
  it('only the publish purposes set a catalog version status', () => {
    const publish = ['platform.catalog.publish', 'platform.job.catalog_publish'];
    const applied = ['org_mode.scan.device.type_applied'];
    const history = [
      'id',
      'scanner_id',
      'session_id',
      'from_type',
      'to_type',
      'at',
      'actor_user_id',
      'epoch_before',
      'contact_before',
      'reached_at',
    ];
    const answer = ['applied_at', 'applied_ok', 'applied_reason', 'fallback', 'refused_offline'];
    expect(RESTRICTED_COLUMNS).toEqual({
      catalog_versions: { status: publish, published_at: publish },
      scanner_type_changes: {
        ...Object.fromEntries(history.map((c) => [c, []])),
        ...Object.fromEntries(answer.map((c) => [c, applied])),
      },
      users: {
        last_roles: ['platform.user.admin_role_drop', 'platform.job.idp.admin_role_drop'],
      },
    });
    const refuse = (purpose: string, col: string) =>
      restrictedColumnRefusal('catalog_versions', purpose, [col]);
    expect(refuse('platform.catalog.save', 'status')).toMatch(/platform\.catalog\.publish/);
    expect(refuse('platform.job.catalog_publish', 'status')).toBe(null);
    expect(refuse('platform.catalog.save', 'doc_json')).toBe(null);
    expect(refuse('platform.catalog.publish', 'status')).toBe(null);
  });

  it('lets the admin role drop set last_roles and nothing else on users', () => {
    for (const purpose of ['platform.user.admin_role_drop', 'platform.job.idp.admin_role_drop']) {
      expect(restrictedColumnRefusal('users', purpose, ['last_roles'])).toBe(null);
      expect(restrictedColumnRefusal('users', purpose, ['status'])).toMatch(/last_roles/);
      expect(restrictedColumnRefusal('users', purpose, ['last_roles', 'status'])).not.toBe(null);
    }
  });
});

describe('column rules', () => {
  it('merge per table and column across areas', () => {
    expect(
      mergeColumnRules([
        { columns: { t: { a: ['p1'], b: ['p1'] } } },
        { columns: { t: { a: ['p2', 'p1'], c: ['p3'] }, u: { x: ['p4'] } } },
      ]),
    ).toEqual({ t: { a: ['p1', 'p2'], b: ['p1'], c: ['p3'] }, u: { x: ['p4'] } });
  });

  // A platform table lists what a grant may write; an org table's update may set any of its columns. An
  // edge child is written through `g.joined`, which no column rule checks, so it gets no list.
  it('only name columns the guarded table lets a grant write', async () => {
    for (const [table, cols] of Object.entries(RESTRICTED_COLUMNS)) {
      const t = GUARDED_TABLES[table];
      if (t?.org) expect(t.edges, `${table} is an edge child`).toBeUndefined();
      const fixed = t?.org
        ? new Set([...ownedColumns(t, 'org_mode'), ...epochColumns(table)])
        : null;
      const allowed = t?.platform
        ? t.platform.columns
        : t?.org
          ? (await all<{ name: string }>(env.DB, `SELECT name FROM pragma_table_info('${table}')`))
              .map((c) => c.name)
              .filter((c) => !fixed?.has(c))
          : [];
      for (const column of Object.keys(cols))
        expect(allowed, `${table}.${column}`).toContain(column);
    }
  });

  it('refuse an update or upsert column for a purpose not listed', () => {
    const only = RESTRICTED_COLUMNS.catalog_versions?.status?.[0] ?? '';
    expect(only).not.toBe('');
    const t = 'catalog_versions';
    expect(updateColumnRefusal(t, 'other.purpose', { set: { status: 1 } })).toContain(only);
    expect(updateColumnRefusal(t, only, { set: { status: 1 } })).toBeNull();
    for (const o of [
      { update: ['status'] },
      { copy: { status: 'x' } },
      { set: { published_at: 1 } },
    ]) {
      expect(upsertColumnRefusal(t, 'other.purpose', o)).toContain(only);
      expect(upsertColumnRefusal(t, only, o)).toBeNull();
    }
    expect(upsertColumnRefusal(t, 'other.purpose', { update: ['doc_json'] })).toBeNull();
    const s = 'scanner_type_changes';
    const applied = 'org_mode.scan.device.type_applied';
    expect(
      updateColumnRefusal(s, 'org_mode.scan.device.update', { inc: ['refused_offline'] }),
    ).toContain(applied);
    expect(
      updateColumnRefusal(s, applied, { set: { applied_at: 1 }, inc: ['refused_offline'] }),
    ).toBeNull();
    expect(updateColumnRefusal(s, applied, { set: { to_type: 'kiosk' } })).toMatch(
      /set only by \./,
    );
  });
});

// D17-09 (every create grant composes notRestricted() for unpaid orgs) is PLANNED under S6: its acceptance test is a
// registry-wide create-grant test, and it needs org.restricted, which does not exist yet.
describe('the restricted registry keeps its shape', () => {
  it('names only guarded tables', () => {
    for (const table of Object.keys(RESTRICTED_TABLES))
      expect(GUARDED_TABLES[table], table).toBeDefined();
  });

  it('lists as insert-only only purposes that are restricted on the table', () => {
    for (const [table, purposes] of Object.entries(INSERT_ONLY_PURPOSES))
      for (const purpose of purposes)
        expect(RESTRICTED_TABLES[table], `${table} ${purpose}`).toContain(purpose);
  });
});
