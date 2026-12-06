import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeIdp, installFakeIdp } from '../../../../test/helpers/fake-idp.ts';
import { fixtures, makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { recordUsersPending, setUsersState } from './repo-users-member.ts';

let h: TestHarness;
const URL = '/api/v1/platform/idp/groups/users/members';

beforeEach(async () => {
  h = await harness();
  installFakeIdp(h.env, createFakeIdp());
  await run(h.env.DB, 'DELETE FROM idp_users_member');
});
afterEach(() => h.restore());

describe('users group members', () => {
  it('pages the members with name and email', async () => {
    const f = fixtures(h.env, h.clock);
    const user = await makeUser(f);
    for (let i = 0; i < 101; i++) {
      await recordUsersPending(h.env.DB, `sub-${String(i).padStart(3, '0')}`, user.id, i);
      await setUsersState(h.env.DB, `sub-${String(i).padStart(3, '0')}`, 'confirmed');
    }
    const admin = await makeSession(f, { userId: user.id, roles: ['admin', 'user'] });
    const one = (await (await h.call(URL, { headers: admin.headers })).json()) as {
      items: { name: string | null; email: string | null }[];
      nextCursor: string | null;
    };
    expect(one.items).toHaveLength(100);
    expect(one.nextCursor).toBe('100');
    expect(one.items[0]).toMatchObject({ email: user.primaryEmail });
    const two = (await (await h.call(`${URL}?cursor=100`, { headers: admin.headers })).json()) as {
      items: unknown[];
      nextCursor: string | null;
    };
    expect(two.items).toHaveLength(1);
    expect(two.nextCursor).toBeNull();
  });

  it('lists what PassBook added as derived, to an admin and to a groups key', async () => {
    const f = fixtures(h.env, h.clock);
    const user = await makeUser(f);
    await recordUsersPending(h.env.DB, 'sub-a', user.id, 5);
    await setUsersState(h.env.DB, 'sub-a', 'confirmed');
    const admin = await makeSession(f, { userId: user.id, roles: ['admin', 'user'] });
    const key = await makeApiKey(f, {
      orgId: null,
      kind: 'platform',
      scopes: ['platform:groups'],
      expiresAt: h.clock.now() + 86_400_000,
      ipAllow: ['198.51.100.0/24'],
    });
    const keyed = { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
    for (const [headers, contact] of [
      [admin.headers, { email: user.primaryEmail }],
      [keyed, { name: null, email: null }],
    ] as const) {
      const res = await h.call(URL, { headers });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        items: [
          {
            id: 'sub-a',
            subject: 'sub-a',
            userId: user.id,
            source: 'derived',
            createdAt: 5,
            ...contact,
          },
        ],
      });
    }
  });
});
