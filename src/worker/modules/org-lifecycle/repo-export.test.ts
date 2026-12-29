import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { INTERNAL_EVENT_KINDS } from '../events/repo.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { EXPORT_ENTITIES, exportPage } from './repo-export.ts';
import { EXPORT_EXCLUDED } from './repo-export-excluded.ts';
import { PURGE_NOT_TENANT } from './repo-plan-keep.ts';

/** The invited address is only projected for members, so the invitations table stays excluded. */
const tablesOf = (select: string) =>
  [
    ...select
      .replace(/\(SELECT i\.email FROM org_invitations i[^)]*\)/g, '')
      .matchAll(/\b(?:FROM|JOIN)\s+([a-z_0-9]+)/g),
  ].map((m) => m[1] ?? '');

async function schemaTables(): Promise<string[]> {
  const rows = await all<{ name: string }>(
    env.DB,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'",
  );
  return rows.map((r) => r.name);
}

describe('the export against the migrated schema', () => {
  it('covers every table: an entity, excluded with a reason, or not tenant data', async () => {
    const tables = await schemaTables();
    const exported = new Set(EXPORT_ENTITIES.flatMap((e) => tablesOf(e.select)));
    const unaccounted = tables.filter(
      (t) => !exported.has(t) && !(t in EXPORT_EXCLUDED) && !(t in PURGE_NOT_TENANT),
    );
    expect(
      unaccounted,
      'Add each to EXPORT_ENTITIES (repo-export.ts) or EXPORT_EXCLUDED with a reason',
    ).toEqual([]);
    for (const t of Object.keys(EXPORT_EXCLUDED)) {
      expect(tables, t).toContain(t);
      expect(exported.has(t), `${t} is both exported and excluded`).toBe(false);
      expect(EXPORT_EXCLUDED[t]?.length, t).toBeGreaterThan(10);
    }
  });

  it('leaves no gap: every exclusion has a real reason', () => {
    expect(Object.entries(EXPORT_EXCLUDED).filter(([, why]) => /^gap\b/i.test(why))).toEqual([]);
  });

  it('exports the brands of the org and no other', async () => {
    const ent = EXPORT_ENTITIES.find((e) => e.name === 'brands');
    expect(ent).toBeDefined();
    const orgs = ['exp-brand-a', 'exp-brand-b'];
    for (const o of orgs) {
      await env.DB.prepare(
        "INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', 1, 1)",
      )
        .bind(o, o, o)
        .run();
      await env.DB.prepare(
        "INSERT INTO brands (id, org_id, name, created_at, updated_at) VALUES (?, ?, 'B', 1, 1)",
      )
        .bind(`br-${o}`, o)
        .run();
    }
    const page = await exportPage(
      env.DB,
      ent as (typeof EXPORT_ENTITIES)[number],
      'exp-brand-a',
      0,
      10,
    );
    expect(JSON.stringify(page)).toContain('br-exp-brand-a');
    expect(JSON.stringify(page)).not.toContain('br-exp-brand-b');
  });

  it('exports issuer terms only for the requested org, even for a reused policy id', async () => {
    const policies = EXPORT_ENTITIES.find((entity) => entity.name === 'profile_sharing_policies');
    if (!policies) throw new Error('Missing sharing policy export');
    const orgs = ['exp-policy-a', 'exp-policy-b'];
    for (const org of orgs) {
      await env.DB.prepare(
        "INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', 1, 1)",
      )
        .bind(org, org, org)
        .run();
      await env.DB.prepare(
        `INSERT INTO profile_sharing_policies
          (org_id, mode, policy_id, version, terms_json, approved_by, approved_at)
          VALUES (?, 'test', ?, 1, ?, ?, 1)`,
      )
        .bind(
          org,
          sharingPolicyFixture.policyId,
          JSON.stringify({ ...sharingPolicyFixture, recipient: org }),
          'private-approver',
        )
        .run();
    }
    const { rows } = await exportPage(env.DB, policies, 'exp-policy-a', 0, 10);
    expect(rows).toEqual([
      {
        mode: 'test',
        policy_id: sharingPolicyFixture.policyId,
        version: 1,
        terms_json: JSON.stringify({ ...sharingPolicyFixture, recipient: 'exp-policy-a' }),
        approved_at: 1,
        retired_at: null,
      },
    ]);
  });

  it('keeps private profiles, consent evidence and credential links out of every query', () => {
    const privateTables = [
      'people',
      'test_people',
      'person_fields',
      'person_field_versions',
      'person_media',
      'subject_links',
      'profile_relationships',
      'profile_requests',
      'profile_decisions',
      'profile_grant_fields',
      'profile_access_events',
      'profile_card_details',
      'carrier_assignments',
      'credential_bindings',
      'shared_sun_components',
      'shared_sun_claims',
      'tag_record_issues',
      'scan_presentations',
      'admission_preselections',
      'admission_guest_invites',
    ];
    const exported = new Set(EXPORT_ENTITIES.flatMap((entity) => tablesOf(entity.select)));
    for (const table of privateTables) expect(exported.has(table), table).toBe(false);
    const identifiers =
      /\b(?:person_id|test_person_id|profile_id|subject_id|relationship_id|inventory_ref|credential_id|handle_digest)\b/i;
    for (const entity of EXPORT_ENTITIES)
      expect(entity.select, entity.name).not.toMatch(identifiers);
  });

  it('every entity is valid SQL against the schema', async () => {
    const broken: string[] = [];
    for (const entity of EXPORT_ENTITIES)
      await exportPage(env.DB, entity, 'no-such-org', 0, 1).catch((e: Error) =>
        broken.push(`${entity.name}: ${e.message}`),
      );
    expect(broken).toEqual([]);
  });

  it('never selects a secret, a hash or key material', () => {
    const secret =
      /ciphertext|wrapped_dek|kek_version|(^|[\s,.])iv\b|_hash\b|token|secret|pin\b|tag_ref/i;
    const leaks = EXPORT_ENTITIES.filter((e) =>
      secret.test(e.select.slice(0, e.select.indexOf(' FROM '))),
    ).map((e) => e.name);
    expect(leaks).toEqual([]);
  });
});

describe('identify mode in the export', () => {
  const columns = (name: string) => {
    const e = EXPORT_ENTITIES.find((x) => x.name === name);
    const sel = e?.select ?? '';
    return sel
      .slice(sel.indexOf('SELECT') + 6, sel.indexOf(' FROM '))
      .split(',')
      .map((c) => c.trim().replace(/^.*\./, ''));
  };

  it('carries scans.identify_id and scan_staff.identify', () => {
    expect(columns('scans')).toContain('identify_id');
    expect(columns('scan_staff')).toContain('identify');
  });

  it('exports identify rows without the actor key or the idempotency key', () => {
    const cols = columns('scan_identifies');
    expect(cols).toContain('pass_id');
    expect(cols).not.toContain('actor_key');
    expect(cols).not.toContain('idempotency_key');
  });
});

describe('internal event kinds in the export filter', () => {
  it('are plain words, safe to inline in SQL', () => {
    for (const k of INTERNAL_EVENT_KINDS) expect(k).toMatch(/^[a-z_]+$/);
  });
});
