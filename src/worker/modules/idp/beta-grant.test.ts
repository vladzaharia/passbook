import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { person, world } from './access-test-fixtures.ts';

describe('beta platform role grant', () => {
  it('accepts a live beta grant and refuses a role the table does not know', async () => {
    const f = await world();
    const p = await person(f, { lastRoles: ['user'] });
    const grant = (id: string, role: string) =>
      run(
        env.DB,
        'INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, ?, ?, 1)',
        [id, p.id, role, p.id],
      );
    await grant('beta-1', 'beta');
    const live = await all<{ role: string }>(
      env.DB,
      'SELECT role FROM platform_role_grants WHERE user_id = ? AND revoked_at IS NULL',
      [p.id],
    );
    expect(live.map((r) => r.role)).toEqual(['beta']);
    await expect(grant('beta-2', 'beta')).rejects.toThrow();
    await expect(grant('x-1', 'staff')).rejects.toThrow();
  });
});
