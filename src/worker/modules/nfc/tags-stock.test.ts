import { beforeAll, expect, it } from 'vitest';
import { makeApiKey, makeSession } from '../../../../test/helpers/index.ts';
import { MODE_HEADER, type Mode } from '../../../shared/contracts/common.ts';
import { TagDetailSchema, TagListSchema, TagSchema } from '../../../shared/contracts/nfc-tags.ts';
import { createApp } from '../../app.ts';
import { createAuthStores } from '../../stores.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { tagFixture } from './tags-test-fixtures.ts';

let f: Awaited<ReturnType<typeof tagFixture>>;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  f = await tagFixture();
  app = createApp({ stores: (env) => createAuthStores(env, f.kit.clock), clock: f.kit.clock });
});

async function setup(mode: Mode = 'test') {
  const tenant = await f.org();
  const orgId = tenant.org.id;
  const { headers } = await makeSession(f.kit.fx, {
    userId: tenant.operator.id,
    roles: ['user'],
    authTime: f.kit.clock.now(),
  });
  const pass = await f.pass(orgId, { mode });
  const call = (path: string, method = 'GET', body?: unknown, auth = headers) =>
    app.request(
      `https://wallet.test/api/v1/nfc${path}`,
      {
        method,
        headers: { ...auth, [MODE_HEADER]: mode, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      f.kit.env,
    );
  const assigned = await call(`/passes/${pass.id}/tags/assign`, 'POST', {
    id: f.nextUid(),
    binding: 'pass',
  });
  expect(assigned.status, await assigned.clone().text()).toBe(200);
  const tag = TagSchema.parse(await assigned.json());
  const detail = async (auth = headers) => {
    const result = await call(`/tags/${tag.id}`, 'GET', undefined, auth);
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toContain('no-store');
    return TagDetailSchema.parse(await result.json());
  };
  const spare = async () => {
    const unbound = await call(`/bindings/${tag.binding?.id}`, 'DELETE');
    expect(unbound.status).toBe(200);
    expect(await unbound.json()).not.toHaveProperty('canRegisterStock');
  };
  const register = (condition: 'verified_stock' | 'unknown') =>
    call(`/orgs/${orgId}/carriers`, 'POST', {
      tagId: tag.id,
      lotId: f.kit.ctx.ids.id(),
      condition,
    });
  return { call, detail, spare, register, orgId, tag };
}

it.each(['verified_stock', 'unknown'] as const)(
  'offers a spare only until its first %s stock registration, including concurrent attempts',
  async (condition) => {
    const { detail, spare, register, tag, orgId, call } = await setup();
    expect((await detail()).canRegisterStock).toBe(false);
    await spare();
    expect((await detail()).canRegisterStock).toBe(true);
    const list = await (await call(`/tags?orgId=${orgId}`)).json();
    expect(TagListSchema.parse(list).items[0]?.id).toBe(tag.id);
    expect(list).not.toHaveProperty('items.0.canRegisterStock');
    const results = await Promise.all([register(condition), register(condition)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const current = await detail();
    expect(current).toMatchObject({ state: 'spare', canRegisterStock: false });
    expect(current).not.toHaveProperty('carrierId');
    expect((await register('verified_stock')).status).toBe(409);
  },
);

it('omits the flag for read-only sessions, API keys and Live, and refuses a foreign org', async () => {
  const { detail, spare, orgId, call, tag } = await setup();
  await spare();
  const user = await f.user();
  await grantKitMembership(f.kit, orgId, user.id, ['read_only']);
  const viewer = await makeSession(f.kit.fx, { userId: user.id, roles: ['user'] });
  expect(await detail(viewer.headers)).not.toHaveProperty('canRegisterStock');
  const key = await makeApiKey(f.kit.fx, {
    orgId,
    scopes: ['nfc:read'],
    mode: 'test',
    expiresAt: f.kit.clock.now() + 86_400_000,
  });
  expect(await detail(key.headers)).not.toHaveProperty('canRegisterStock');
  const foreign = await f.org();
  expect((await call(`/tags/${tag.id}`, 'GET', undefined, foreign.headers)).status).toBe(404);
  const live = await setup('live');
  await live.spare();
  expect(await live.detail()).not.toHaveProperty('canRegisterStock');
});

it('withdraws eligibility for a lost or retired tag before any stock action', async () => {
  const { detail, call, tag } = await setup();
  expect((await call(`/tags/${tag.id}/lost`, 'POST', {})).status).toBe(200);
  expect(await detail()).toMatchObject({ state: 'lost', canRegisterStock: false });
  expect((await call(`/tags/${tag.id}/retire`, 'POST', {})).status).toBe(200);
  expect(await detail()).toMatchObject({ state: 'retired', canRegisterStock: false });
});
