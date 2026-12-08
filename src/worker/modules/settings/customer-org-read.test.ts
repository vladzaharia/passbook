import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { fakeRateLimiter, fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { OrgSettingsSchema } from '../../../shared/contracts/settings.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { clearSettingsCache, getOrgSettings } from './service.ts';

let appEnv: AppEnv;
beforeAll(async () => {
  appEnv = await makeEnv({ RL_API_KEY: fakeRateLimiter({ limit: 1000 }) });
});

const BANNED = { slots: { in: { word: 'Denied' } } };

describe('a stored word that the lint later bans', () => {
  it('the write schema refuses it', () => {
    expect(OrgSettingsSchema.safeParse({ 'screen.customer.verdict': BANNED }).success).toBe(false);
  });

  it('still reads: the registry does not drop it', async () => {
    const org = await makeOrg(fixtures(appEnv));
    await run(
      env.DB,
      'INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)',
      [`org:${org.id}`, 'screen.customer.verdict', JSON.stringify(BANNED)],
    );
    clearSettingsCache(env.DB);
    const settings = await getOrgSettings(createServiceContext(appEnv), org.id);
    expect(settings['screen.customer.verdict']).toMatchObject(BANNED);
  });
});
