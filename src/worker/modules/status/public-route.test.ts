import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { STATUS_SLOT } from '../../../web/developers/pages/status.tsx';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { seedNote } from './incident-test-fixtures.ts';
import { clearPublicStatusMemo } from './public.ts';

const ORIGIN = 'https://passbook.mobile';
const MANIFEST = {
  '/developers/status': { asset: '/developers/status', type: 'text/html; charset=utf-8' },
};

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const appEnv = (): AppEnv =>
  ({
    ...rk.kit.env,
    ASSETS: {
      fetch: async (input: Request) => {
        const path = new URL(input.url).pathname;
        if (path === '/developers/manifest.json') return Response.json(MANIFEST);
        if (path === '/developers/status')
          return new Response(`<main><h1>Status</h1>${STATUS_SLOT}</main>`, {
            headers: { 'content-type': 'text/html', etag: '"v1"' },
          });
        return new Response('spa', { headers: { 'content-type': 'text/html' } });
      },
    },
  }) as unknown as AppEnv;

const app = createApp({ stores: fakeAuth(ORIGIN).stores });
const call = (path: string) => app.request(`${ORIGIN}${path}`, {}, appEnv());

describe('/developers/status', () => {
  it('is public: the page fills its slot from the platform checks and is cached for 30 seconds', async () => {
    const res = await call('/developers/status');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain(STATUS_SLOT);
    expect(html).toContain('Apple push');
    expect(html).toContain('Webhook delivery');
    expect(res.headers.get('cache-control')).toBe('public, max-age=30, no-transform');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('serves the same data as JSON, with only the public fields', async () => {
    const res = await call('/developers/status.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    const body = (await res.json()) as { components: { id: string }[] };
    expect(body.components.map((c) => c.id)).toEqual(['api', 'apple_push', 'email', 'webhooks']);
    // Google and Samsung are listed only once a platform credential exists.
    expect(Object.keys(body).sort()).toEqual(['checkedAt', 'components', 'incidents', 'overall']);
  });
});

describe('/developers/status and targeted notes', () => {
  it('never serves a targeted note or a target field, as HTML or JSON, and keeps the platform-wide one', async () => {
    const db = rk.kit.env.DB;
    await run(db, 'DELETE FROM status_incidents');
    const org = await makeOrg(rk.kit.fx, { name: 'Route Target Gym' });
    const at = rk.kit.clock.now();
    await seedNote(db, { id: 'wide', title: 'Wide route note', startedAt: at });
    await seedNote(db, {
      id: 'targeted',
      title: 'Targeted route note',
      audience: 'orgs',
      orgIds: [org.id],
      startedAt: at,
    });
    clearPublicStatusMemo(db);
    // The cache keys on origin and path alone (the query is ignored), so drop the earlier responses.
    for (const path of ['/developers/status', '/developers/status.json'])
      await caches.default.delete(new Request(`${ORIGIN}${path}`, { method: 'GET' }));
    const json = await (await call('/developers/status.json')).text();
    const html = await (await call('/developers/status')).text();
    expect(json).toContain('Wide route note');
    for (const text of [json, html]) {
      for (const hidden of [
        'Targeted route note',
        'Route Target Gym',
        org.id,
        '"audience"',
        '"orgIds"',
      ])
        expect(text).not.toContain(hidden);
    }
    await run(db, 'DELETE FROM status_incidents');
  });
});
