import { expect, it } from 'vitest';
import { makeEnv, TEST_NOW } from '../../../../test/helpers/index.ts';
import { SessionResponseSchema } from '../../../shared/contracts/session.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { ManualClock } from '../../platform/clock.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { myProfile, saveProfile } from './service.ts';

it('advertises private editing only for the selected personal browser sessions', async () => {
  const env = await makeEnv();
  const clock = new ManualClock(TEST_NOW);
  const ctx = createServiceContext(env, { clock });
  const owner = await profileOwner(ctx);
  const other = await profileOwner(ctx);
  const app = createApp({
    clock,
    stores: { ...denyAllStores, sessions: createSessionStore(env, clock) },
  });
  const get = async (headers: Record<string, string>) => {
    const response = await app.request('https://wallet.test/api/v1/session', { headers }, env);
    expect(response.status).toBe(200);
    return SessionResponseSchema.parse(await response.json());
  };
  env.PROFILE_TEST_USER_IDS = owner.owner.id;
  expect(await get(owner.headers)).toMatchObject({ authenticated: true, profileEditing: true });
  expect(await get(await owner.login('magic_link'))).toHaveProperty('profileEditing', true);
  expect(await get(other.headers)).not.toHaveProperty('profileEditing');
  expect(await get(await owner.login('oidc', 'app'))).not.toHaveProperty('profileEditing');
  const { etag } = await myProfile(ctx, owner.principal);
  await saveProfile(ctx, owner.principal, {
    body: { preferredName: 'Example' },
    ifMatch: etag,
    key: 'maintenance-after-rollback',
  });
  env.PROFILE_TEST_USER_IDS = other.owner.id;
  expect(await get(owner.headers)).toHaveProperty('profileEditing', false);
  delete env.PROFILE_PRIVATE_ENABLED;
  expect(await get(owner.headers)).toHaveProperty('profileEditing', false);
  expect(await get(other.headers)).not.toHaveProperty('profileEditing');
  expect(await get(await owner.login('magic_link'))).not.toHaveProperty('profileEditing');
  expect(await get(await owner.login('oidc', 'app'))).not.toHaveProperty('profileEditing');
});
