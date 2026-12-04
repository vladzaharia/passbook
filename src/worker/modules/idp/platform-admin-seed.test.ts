import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import migration from '../../../../migrations/0497_idp_platform_admin.sql?raw';
import { all, run } from '../../platform/db.ts';
import { person, world } from './access-test-fixtures.ts';

/** The seed statement of the migration, run again against users made after it was applied. */
const seed = migration.slice(
  migration.indexOf('INSERT INTO platform_role_grants (id, user_id, role'),
);
const SEED = seed
  .slice(0, seed.indexOf(';') + 1)
  .replace(
    "WHERE u.status = 'active'",
    "WHERE u.status = 'active' AND NOT EXISTS (SELECT 1 FROM platform_role_grants x WHERE x.id = 'seed-admin-' || u.id)",
  );

describe('platform admin seed', () => {
  it('grants every active linked admin and nobody else', async () => {
    expect(SEED).toContain('SELECT');
    const f = await world();
    const admin = await person(f, { lastRoles: ['admin', 'user'] });
    const plain = await person(f, { lastRoles: ['user'] });
    const unlinked = await person(f, { lastRoles: ['admin', 'user'], link: false });
    const off = await person(f, { lastRoles: ['admin', 'user'] });
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [off.id]);
    await run(env.DB, SEED);
    const held = (
      await all<{ user_id: string; role: string; granted_by: string }>(
        env.DB,
        'SELECT user_id, role, granted_by FROM platform_role_grants WHERE revoked_at IS NULL AND role = ?',
        ['platform_admin'],
      )
    ).map((g) => g.user_id);
    expect(held).toContain(admin.id);
    for (const p of [plain, unlinked, off]) expect(held).not.toContain(p.id);
  });

  it('picks up an owner whose last sign-in was an email link, from the identity groups', async () => {
    const f = await world();
    const owner = await person(f, { lastRoles: ['user'] });
    const other = await person(f, { lastRoles: ['user'] });
    await run(env.DB, 'UPDATE auth_identities SET groups = ? WHERE user_id = ?', [
      JSON.stringify(['wallet_users', 'wallet_admins']),
      owner.id,
    ]);
    await run(env.DB, 'UPDATE auth_identities SET groups = ? WHERE user_id = ?', [
      JSON.stringify(['wallet_users']),
      other.id,
    ]);
    await run(env.DB, SEED);
    const held = (
      await all<{ user_id: string }>(
        env.DB,
        "SELECT user_id FROM platform_role_grants WHERE revoked_at IS NULL AND role = 'platform_admin'",
      )
    ).map((g) => g.user_id);
    expect(held).toContain(owner.id);
    expect(held).not.toContain(other.id);
  });
});
