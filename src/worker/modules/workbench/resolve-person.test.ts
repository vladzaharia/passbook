import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { editSessionAuthority } from '../../../../test/helpers/triggers.ts';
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
    await editSessionAuthority(t.kit.env.DB, 'UPDATE sessions SET roles = ?1 WHERE user_id = ?2', [
      JSON.stringify(roles),
      d.user.id,
    ]);
    return t.call('GET', `/api-keys?orgId=${d.made.orgId}`, t.asClient(token));
  }

  it('refuses a person who no longer holds the developer capability', async () => {
    const res = await keys(['user']);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('admits a platform admin without the developer group: the capability is implied', async () => {
    expect((await keys(['admin'])).status).toBe(200);
  });

  it('admits a person who holds the developer group', async () => {
    expect((await keys(['developer'])).status).toBe(200);
  });
});
