import { expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { ManualClock } from '../../platform/clock.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { privateProfileEnabled } from './profile-rollout.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { myProfile, saveProfile } from './service.ts';

it('limits new private values to the selected cohort while preserving retries and removal', async () => {
  const base = createServiceContext(await makeEnv(), { clock: new ManualClock(TEST_NOW) });
  const { principal } = await profileOwner(base);
  const userId = principal.userId;
  const context = (enabled: string | undefined, users: string | undefined) => {
    const env = { ...base.env };
    if (enabled === undefined) delete env.PROFILE_PRIVATE_ENABLED;
    else env.PROFILE_PRIVATE_ENABLED = enabled;
    if (users === undefined) delete env.PROFILE_TEST_USER_IDS;
    else env.PROFILE_TEST_USER_IDS = users;
    return { ...base, env };
  };
  const open = context('1', userId);
  const missing = context(undefined, userId);
  const malformed = context('1', `${userId},*`);
  const outside = context('1', 'another-user');
  const unscoped = context('1', undefined);
  expect(privateProfileEnabled(unscoped, userId)).toBe(true);
  const { etag } = await myProfile(base, principal);
  const edit = { body: { preferredName: 'Example' }, ifMatch: etag, key: 'private-cohort' };
  for (const closed of [missing, malformed, outside]) {
    expect(privateProfileEnabled(closed, userId)).toBe(false);
    await expect(saveProfile(closed, principal, edit)).rejects.toMatchObject({
      status: 403,
      code: 'PROFILE_UNAVAILABLE',
    });
  }
  const saved = await saveProfile(open, principal, edit);
  expect((await myProfile(missing, principal)).fields.preferredName).toBe('Example');
  expect(await saveProfile(missing, principal, edit)).toEqual(saved);
  await expect(
    saveProfile(missing, principal, {
      body: { preferredName: null, fullName: 'New name' },
      ifMatch: saved.etag,
      key: 'private-mixed',
    }),
  ).rejects.toMatchObject({ code: 'PROFILE_UNAVAILABLE' });
  await saveProfile(missing, principal, {
    body: { preferredName: null },
    ifMatch: saved.etag,
    key: 'private-remove',
  });
  expect((await myProfile(missing, principal)).fields.preferredName).toBeNull();
});
