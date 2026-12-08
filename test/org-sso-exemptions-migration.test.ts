import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { h, member, org, setup, teardown } from '../src/worker/modules/api-keys/test-kit.ts';
import { all, run } from '../src/worker/platform/db.ts';

beforeEach(setup);
afterEach(teardown);

type Migration = { name: string; queries: string[] };
const migration = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS.find((m) =>
  m.name.endsWith('0611_org_sso_exemptions.sql'),
);

describe('org sign-on exemptions migration', () => {
  it('allows two active org admins, no more, and drops a row when the membership ends', async () => {
    expect(migration).toBeDefined();
    const exempt = (userId: string) =>
      run(
        h.env.DB,
        'INSERT INTO org_sso_exemptions (org_id, user_id, created_by, created_at) VALUES (?, ?, ?, 1)',
        [org.id, userId, userId],
      );
    const a = await member('org_admin');
    const b = await member('org_admin');
    const c = await member('org_admin');
    const reader = await member('read_only');
    await exempt(a.user.id);
    await exempt(b.user.id);
    await expect(exempt(c.user.id)).rejects.toThrow(/limit/);
    await run(h.env.DB, 'DELETE FROM org_sso_exemptions WHERE user_id = ?', [b.user.id]);
    await expect(exempt(reader.user.id)).rejects.toThrow(/org admin/);
    await run(h.env.DB, 'UPDATE org_memberships SET revoked_at = 5 WHERE id = ?', [a.membershipId]);
    expect(await all(h.env.DB, 'SELECT 1 FROM org_sso_exemptions')).toHaveLength(0);
  });
});
