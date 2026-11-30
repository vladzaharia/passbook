import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { workbenchKit } from './workbench-test-fixtures.ts';

let t: Awaited<ReturnType<typeof workbenchKit>>;
beforeAll(async () => {
  t = await workbenchKit();
});
afterAll(() => vi.unstubAllGlobals());

/** The sandbox person is admitted as a member token's session is: the capability and console checks hold on the key routes. */
describe('Sandbox person admission', () => {
  async function keys(roles: string[]) {
    const d = await t.developer();
    const { token } = await t.wbMint(d.browser, d.made.orgId);
    // Authority is immutable in normal operation; a row edited out of band must still not be served.
    await run(t.kit.env.DB, 'DROP TRIGGER sessions_authority_immutable');
    await run(t.kit.env.DB, 'UPDATE sessions SET roles = ?1 WHERE user_id = ?2', [
      JSON.stringify(roles),
      d.user.id,
    ]);
    t.kit.env.OIDC_CONSOLE_GROUP_REQUIRED = 'true';
    try {
      return await t.call('GET', `/api-keys?orgId=${d.made.orgId}`, t.asClient(token));
    } finally {
      t.kit.env.OIDC_CONSOLE_GROUP_REQUIRED = 'false';
    }
  }

  it('refuses a person who no longer holds the developer capability', async () => {
    expect((await keys(['user'])).status).toBeGreaterThanOrEqual(401);
  });
});
