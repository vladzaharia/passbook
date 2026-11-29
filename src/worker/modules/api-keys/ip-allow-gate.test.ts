import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refusedBy, setLimit } from '../../../../test/helpers/index.ts';
import { create, h, keyBody, member, org, setup, teardown } from './test-kit.ts';

let session: Record<string, string>;

beforeAll(async () => {
  await setup();
  session = (await member('org_admin')).session.headers;
});
afterAll(teardown);

const withIps = () => ({ ...keyBody(org.id), ipAllow: ['198.51.100.0/24'] });

describe('api.ipAllow', () => {
  it('is allowed on a plan that includes it', async () => {
    expect(await refusedBy(await create(session, withIps()))).toBeNull();
  });

  it('refuses an IP allow list below the plan, but a key without one is made', async () => {
    await setLimit(h.env.DB, org.id, 'api.ipAllow', 0);
    expect(await refusedBy(await create(session, withIps()))).toMatchObject({
      code: 'FEATURE_NOT_INCLUDED',
      feature: 'api.ipAllow',
    });
    expect(await refusedBy(await create(session, keyBody(org.id)))).toBeNull();
  });

  it('lets a key that holds a list mint a child after a downgrade, and refuses a new list on a child', async () => {
    await setLimit(h.env.DB, org.id, 'api.ipAllow', 1);
    const parent = (await (
      await create(session, { ...withIps(), scopes: ['api-keys:write', 'passes:read'] })
    ).json()) as { secret: string };
    await setLimit(h.env.DB, org.id, 'api.ipAllow', 0);
    const mint = (body: object) =>
      h.call('/api/v1/api-keys', {
        method: 'POST',
        headers: { authorization: `Bearer ${parent.secret}`, 'cf-connecting-ip': '198.51.100.7' },
        json: { orgId: org.id, name: 'Child', scopes: ['passes:read'], ...body },
      });
    expect(await refusedBy(await mint({}))).toBeNull();
    expect(await refusedBy(await mint({ ipAllow: ['198.51.100.8/32'] }))).toBeNull();
  });
});
