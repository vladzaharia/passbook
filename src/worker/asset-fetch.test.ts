import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../test/helpers/fake-auth.ts';
import { createApp } from './app.ts';
import type { AppEnv } from './platform/env.ts';

const ORIGIN = 'https://wallet.test';
const app = createApp({ stores: fakeAuth(ORIGIN).stores });
const JS = { headers: { 'content-type': 'text/javascript' } };

/** An ASSETS stub that plays one outcome per call: a status, or 'throw'. */
function appEnv(outcomes: (number | 'throw')[], calls: string[]): AppEnv {
  const ASSETS = {
    fetch: async (input: Request) => {
      calls.push(new URL(input.url).pathname);
      const next = outcomes.shift() ?? 200;
      if (next === 'throw') throw new Error('asset layer down');
      return new Response(next === 200 ? 'export {}' : 'error', { ...JS, status: next });
    },
  };
  return { ...(env as AppEnv), ASSETS } as AppEnv;
}

const get = (path: string, e: AppEnv) =>
  app.request(`${ORIGIN}${path}`, { headers: { accept: '*/*' } }, e);

describe('asset reads', () => {
  it.each([['throw' as const], [500 as const], [503 as const]])(
    'tries a chunk again once after %s',
    async (first) => {
      const calls: string[] = [];
      const res = await get('/assets/page-AbC123.js', appEnv([first, 200], calls));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('export {}');
      expect(calls).toEqual(['/assets/page-AbC123.js', '/assets/page-AbC123.js']);
    },
  );

  it('reads once when the first answer is fine, and keeps a missing chunk a 404', async () => {
    const calls: string[] = [];
    expect((await get('/assets/page-AbC123.js', appEnv([200], calls))).status).toBe(200);
    expect((await get('/assets/gone-AbC123.js', appEnv([404], calls))).status).toBe(404);
    expect(calls).toHaveLength(2);
  });

  it('gives up after the second failure', async () => {
    const calls: string[] = [];
    const res = await get('/assets/page-AbC123.js', appEnv([500, 500], calls));
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(calls).toHaveLength(2);
    const thrown = await get('/assets/page-AbC123.js', appEnv(['throw', 'throw'], calls));
    expect(thrown.status).toBe(500);
    expect(calls).toHaveLength(4);
  });
});
