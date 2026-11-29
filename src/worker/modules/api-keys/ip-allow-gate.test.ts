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
});
