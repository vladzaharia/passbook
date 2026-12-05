import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { createApp } from '../../app.ts';
import type { AppEnv } from '../../platform/env.ts';

const ORIGIN = 'https://passbook.mobile';
const SHELL =
  '<!doctype html><head><title>PassBook · Terms of Service</title><meta name="description" content="x"><meta property="og:title" content="x"><meta property="og:description" content="x"><meta property="og:url" content="x"><link rel="canonical" href="x"><script type="module" src="/assets/marketing-legal-x.js"></script></head><body><main id="main" class="lg"></main></body>';

function appEnv(built = true): AppEnv {
  const ASSETS = {
    fetch: async (input: Request) =>
      built && new URL(input.url).pathname === '/marketing/legal'
        ? new Response(SHELL, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        : new Response('<div id="root"></div>', { headers: { 'content-type': 'text/html' } }),
  };
  return { ...env, ASSETS } as unknown as AppEnv;
}

const fake = fakeAuth(ORIGIN);
const app = createApp({ stores: fake.stores, hostPolicy: true });
const call = (path: string, e = appEnv()) => app.request(`${ORIGIN}${path}`, {}, e);
const ids = (html: string) =>
  [...html.matchAll(/<section class="sec [^"]*" id="([^"]+)"/g)].map((m) => m[1]);

describe('legal pages', () => {
  it.each(['terms', 'privacy'])(
    '/%s is the current version, indexable, under the marketing CSP',
    async (doc) => {
      const res = await call(`/${doc}`);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain('id="h1"');
      expect(html).toContain('December 4, 2026');
      expect(html).not.toContain('class="oldbar"');
      expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/${doc}">`);
      expect(res.headers.get('x-robots-tag')).toBe('index, follow');
      expect(res.headers.get('content-security-policy')).toContain(
        'trusted-types passbook-marketing',
      );
    },
  );

  it('a dated address serves that version, permanently, with its own canonical', async () => {
    const res = await call('/terms/2026-12-04');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`href="${ORIGIN}/terms"`);
  });

  it.each(['/terms/2020-01-01', '/privacy/2026-12-05', '/terms/latest', '/terms/2026-12-04x'])(
    '%s is a 404',
    async (path) => {
      expect((await call(path)).status).toBe(404);
    },
  );

  it('a trailing slash redirects', async () => {
    const res = await call('/terms/?for=staff');
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('/terms?for=staff');
  });

  it('a dated URL with a trailing slash redirects', async () => {
    const res = await call('/terms/2026-12-04/?for=staff');
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('/terms/2026-12-04?for=staff');
  });

  it('dated versions cache long, current pages short', async () => {
    expect((await call('/terms/2026-12-04')).headers.get('cache-control')).toContain('immutable');
    expect((await call('/terms')).headers.get('cache-control')).not.toContain('immutable');
  });

  it('?for= filters on the server; the canonical stays unfiltered', async () => {
    const all = ids(await (await call('/terms')).text());
    const res = await call('/terms?for=holders');
    const html = await res.text();
    expect(ids(html).length).toBeLessThan(all.length);
    expect(ids(html).length).toBeGreaterThan(0);
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/terms">`);
  });

  it('an unknown ?for= shows everything', async () => {
    const all = ids(await (await call('/terms')).text());
    expect(ids(await (await call('/terms?for=nobody')).text())).toEqual(all);
  });

  it('a build without the shell is a 404, not the app shell', async () => {
    expect((await call('/terms', appEnv(false))).status).toBe(404);
  });
});
