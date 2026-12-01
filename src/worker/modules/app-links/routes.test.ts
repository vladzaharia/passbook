import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { createApp } from '../../app.ts';
import type { AppEnv } from '../../platform/env.ts';

const ORIGIN = 'https://passbook.mobile';
const app = createApp({ stores: fakeAuth(ORIGIN).stores });
const IOS = 'ABCDE12345.im.plrs.passbook.reader';
const PRINT = Array.from({ length: 32 }, (_, i) =>
  i.toString(16).padStart(2, '0').toUpperCase(),
).join(':');

async function get(path: string, over: Partial<AppEnv> = {}, origin = ORIGIN) {
  const env = await makeEnv({ PUBLIC_BASE_URL: ORIGIN, ...over });
  return app.request(`${origin}/.well-known/${path}`, { redirect: 'manual' }, env);
}

describe('apple-app-site-association', () => {
  it('serves the exact JSON with no redirect', async () => {
    const res = await get('apple-app-site-association', { APP_LINK_IOS_APP_IDS: IOS });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual({
      applinks: {
        details: [
          { appIDs: [IOS], components: [{ '/': '/scan' }, { '/': '/auth/native/return' }] },
        ],
      },
      webcredentials: { apps: [IOS] },
    });
  });

  it('404s while empty or malformed', async () => {
    expect((await get('apple-app-site-association', { APP_LINK_IOS_APP_IDS: '' })).status).toBe(
      404,
    );
    expect((await get('apple-app-site-association', { APP_LINK_IOS_APP_IDS: 'nope' })).status).toBe(
      404,
    );
  });

  it('404s off the canonical host', async () => {
    const res = await get(
      'apple-app-site-association',
      { APP_LINK_IOS_APP_IDS: IOS },
      'https://other.example',
    );
    expect(res.status).toBe(404);
  });
});

describe('assetlinks.json', () => {
  it('404s while the fingerprint list is empty', async () => {
    expect((await get('assetlinks.json', { APP_LINK_ANDROID: '' })).status).toBe(404);
  });

  it('serves the exact JSON when set', async () => {
    const res = await get('assetlinks.json', { APP_LINK_ANDROID: PRINT });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'im.plrs.passbook.reader',
          sha256_cert_fingerprints: [PRINT],
        },
      },
    ]);
  });

  it('404s off the canonical host', async () => {
    expect(
      (await get('assetlinks.json', { APP_LINK_ANDROID: PRINT }, 'https://other.example')).status,
    ).toBe(404);
  });
});
