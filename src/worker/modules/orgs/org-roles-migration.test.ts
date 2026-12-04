import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { fixtures, makeApiKey, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { rule } from '../idp/access-test-fixtures.ts';
import { ruleSources } from '../idp/repo-sources.ts';

const ORG_ROLES_MIGRATION = '0520_org_roles.sql';
const db = env.DB;
const f = fixtures(env);

const queries = () => {
  const found = (
    env as unknown as { TEST_MIGRATIONS: { name: string; queries: string[] }[] }
  ).TEST_MIGRATIONS.find((m) => m.name === ORG_ROLES_MIGRATION);
  if (!found) throw new Error(`${ORG_ROLES_MIGRATION} is not among the test migrations`);
  return found.queries;
};

async function invitation(orgId: string, roles: string[]) {
  const id = f.ids.id();
  await run(
    db,
    'INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 1, 2)',
    [id, orgId, `${id}@example.com`, JSON.stringify(roles), id],
  );
  return id;
}
async function membership(orgId: string, roles: string[]) {
  const user = await makeUser(f);
  const invitationId = await invitation(orgId, roles);
  const id = f.ids.id();
  await run(
    db,
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, 1)',
    [id, orgId, user.id, invitationId, JSON.stringify(roles)],
  );
  return { id, invitationId };
}
const rolesOf = async (table: string, id: string) =>
  JSON.parse(
    (await first<{ roles: string }>(db, `SELECT roles FROM ${table} WHERE id = ?`, [id]))?.roles ??
      'null',
  );

describe(`${ORG_ROLES_MIGRATION}`, () => {
  it('rewrites template_publisher, collapses levels and puts the immutability triggers back', async () => {
    const org = await makeOrg(f);
    // The insert guards name the new set; lift them to plant rows as they stood before the migration.
    await run(db, 'DROP TRIGGER org_memberships_roles_valid');
    await run(db, 'DROP TRIGGER org_invitations_roles_valid');
    await run(db, 'DROP TRIGGER idp_group_rules_valid');
    const publisher = await membership(org.id, ['template_publisher']);
    const both = await membership(org.id, [
      'template_reviewer',
      'template_publisher',
      'template_author',
    ]);
    const levels = await membership(org.id, ['read_only', 'pass_operator', 'integration_admin']);
    const admin = await membership(org.id, ['integration_admin', 'org_admin', 'pass_operator']);
    const clean = await membership(org.id, ['pass_operator', 'template_author']);
    const key = await makeApiKey(f, {
      orgId: org.id,
      roles: ['read_only', 'pass_operator', 'template_publisher'],
    });

    const admin1 = await makeUser(f);
    await run(
      db,
      "INSERT INTO idp_groups (key, kind, friendly_name, created_by, created_at) VALUES ('g_rules', 'custom', 'gg', NULL, 1), ('g_rules2', 'custom', 'gg', NULL, 1)",
    );
    const filter = await rule(f, 'g_rules', org.id, admin1.id, ['pass_operator', 'read_only']);
    const filterAdmin = await rule(f, 'g_rules2', org.id, admin1.id, [
      'org_admin',
      'template_publisher',
      'template_publisher',
      'template_author',
    ]);
    const viewer = await membership(org.id, ['read_only']);

    for (const query of queries()) await run(db, query);

    const rules = async (id: string) =>
      JSON.parse(
        (
          await first<{ org_roles: string }>(
            db,
            'SELECT org_roles FROM idp_group_rules WHERE id = ?',
            [id],
          )
        )?.org_roles ?? 'null',
      );
    // A group rule is an any-of filter: no collapse, Manager joins beside Issuer, a Viewer still matches.
    expect(await rules(filter)).toEqual(['pass_operator', 'read_only', 'manager']);
    expect(await rules(filterAdmin)).toEqual(['org_admin', 'template_reviewer', 'template_author']);
    const viewerUser = await first<{ user_id: string }>(
      db,
      'SELECT user_id FROM org_memberships WHERE id = ?',
      [viewer.id],
    );
    expect((await ruleSources(db, viewerUser?.user_id ?? '')).map((r) => r.rule_id)).toContain(
      filter,
    );
    const audits = await all<{ action: string; target_id: string }>(
      db,
      "SELECT action, target_id FROM audit_log WHERE json_extract(detail, '$.migration') = '0520'",
    );
    expect(
      audits
        .filter((a) => a.action === 'org_membership.roles')
        .map((a) => a.target_id)
        .sort(),
    ).toEqual([publisher.id, both.id, levels.id, admin.id].sort());
    expect(audits.some((a) => a.action === 'api_key.roles' && a.target_id === key.id)).toBe(true);
    // A row that is already one level plus add-ons is neither rewritten nor audited.
    expect(audits.some((a) => a.target_id === clean.id || a.target_id === viewer.id)).toBe(false);

    expect(await rolesOf('org_memberships', publisher.id)).toEqual(['template_reviewer']);
    expect(await rolesOf('org_memberships', both.id)).toEqual([
      'template_author',
      'template_reviewer',
    ]);
    expect(await rolesOf('org_memberships', levels.id)).toEqual([
      'pass_operator',
      'integration_admin',
    ]);
    expect(await rolesOf('org_memberships', admin.id)).toEqual(['org_admin']);
    expect(await rolesOf('org_memberships', clean.id)).toEqual([
      'pass_operator',
      'template_author',
    ]);
    expect(await rolesOf('org_invitations', levels.invitationId)).toEqual([
      'pass_operator',
      'integration_admin',
    ]);
    expect(await rolesOf('org_invitations', publisher.invitationId)).toEqual(['template_reviewer']);
    expect(await rolesOf('api_keys', key.id)).toEqual(['pass_operator', 'template_reviewer']);

    const triggers = await all<{ name: string }>(
      db,
      `SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN
       ('org_memberships_immutable', 'org_invitations_immutable', 'idp_group_rules_immutable', 'api_keys_v2_immutable',
        'org_memberships_roles_valid', 'org_invitations_roles_valid', 'idp_group_rules_valid')`,
    );
    expect(triggers).toHaveLength(7);
    await expect(
      run(db, `UPDATE org_memberships SET roles = '["read_only"]' WHERE id = ?`, [clean.id]),
    ).rejects.toThrow(/immutable membership/);
    await expect(
      run(db, `UPDATE org_invitations SET roles = '["read_only"]' WHERE id = ?`, [
        clean.invitationId,
      ]),
    ).rejects.toThrow(/immutable invitation/);
    await expect(
      run(db, `UPDATE api_keys SET roles = '["read_only"]' WHERE id = ?`, [key.id]),
    ).rejects.toThrow(/immutable/);
    // The insert guards take the new roles and refuse the old one.
    const more = await membership(org.id, ['manager', 'billing']);
    expect(await rolesOf('org_memberships', more.id)).toEqual(['manager', 'billing']);
    await expect(membership(org.id, ['template_publisher'])).rejects.toThrow(/invalid role names/);
    await expect(membership(org.id, ['manager', 'read_only'])).rejects.toThrow(
      /invalid role names/,
    );
    await expect(membership(org.id, ['org_admin', 'billing'])).rejects.toThrow(
      /invalid role names/,
    );
    await expect(invitation(org.id, ['manager', 'pass_operator'])).rejects.toThrow(
      /invalid role names/,
    );
  });
});
