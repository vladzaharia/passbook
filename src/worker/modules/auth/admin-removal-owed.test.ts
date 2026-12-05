import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtures, makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { startSession } from './service.ts';
import { grantPlatformAdmin, harness, type TestHarness } from './test-support.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const sign = { ipPrefix: null, userAgent: null, bindingHash: 'b'.repeat(64) };

describe('sign-in racing an admin removal', () => {
  const rolesAfter = async (group: 'added' | null | 'none', pinned = false) => {
    const user = await makeUser(fixtures(h.env, h.clock));
    // Seeded or added in Polaris ID: PassBook never granted it, so there is no row.
    if (group !== 'none') await grantPlatformAdmin(h.env.DB, user.id);
    // The sign-in read the grant as live, then the revoke committed before the session was written.
    if (group !== 'none')
      await run(
        h.env.DB,
        'UPDATE platform_role_grants SET revoked_at = 1, revoked_by = ?, idp_group = ? WHERE user_id = ?',
        [user.id, group, user.id],
      );
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const result = await startSession(ctx, user.id, ['admin', 'user'], 'oidc', null, sign, pinned);
    const row = await first<{ last_roles: string }>(
      h.env.DB,
      'SELECT last_roles FROM users WHERE id = ?',
      [user.id],
    );
    return { session: result.roles, stored: row?.last_roles ?? '' };
  };

  it.each(['added', null] as const)(
    'keeps admin out of the session and last_roles once the grant is revoked (group %s)',
    async (group) => {
      const { session, stored } = await rolesAfter(group);
      expect(session).not.toContain('admin');
      expect(stored).not.toContain('admin');
    },
  );

  it('keeps admin for a pinned subject with an old revoked grant', async () => {
    const { session, stored } = await rolesAfter('added', true);
    expect(session).toContain('admin');
    expect(stored).toContain('admin');
  });

  it('leaves the roles alone for a group member PassBook never granted', async () => {
    const { session, stored } = await rolesAfter('none');
    expect(session).toContain('admin');
    expect(stored).toContain('admin');
  });
});
