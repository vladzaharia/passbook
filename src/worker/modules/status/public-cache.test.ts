import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppBindings } from '../../platform/context.ts';
import { cachedPublic } from './public-cache.ts';

describe('cachedPublic', () => {
  it('shares one entry across query strings and trailing slashes', async () => {
    let builds = 0;
    const app = new Hono<AppBindings>();
    app.get('/*', (c) =>
      cachedPublic(
        c,
        async () =>
          new Response(`n${++builds}`, { headers: { 'cache-control': 'public, max-age=30' } }),
      ),
    );
    const base = `https://cache.test/${crypto.randomUUID()}.json`;
    for (const suffix of ['', '?a=1', '?a=2', '/', '//']) {
      const res = await app.request(`${base}${suffix}`);
      expect(await res.text()).toBe('n1');
    }
    expect(builds).toBe(1);
  });
});
