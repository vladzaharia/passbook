import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../test/helpers/fake-auth.ts';
import { supportCode } from '../shared/support-code.ts';
import { createApp } from './app.ts';
import { type AppBindings, requestContext } from './platform/context.ts';
import type { AppEnv } from './platform/env.ts';
import { createLogger } from './platform/log.ts';

const ORIGIN = 'https://wallet.test';
const app = createApp({ stores: fakeAuth(ORIGIN).stores });
const PAGE = '<!doctype html><html><head><title>PassBook</title></head><body></body></html>';

/** Like the asset layer: a strong ETag, and a 304 when the request's If-None-Match matches it. */
function appEnv(build: string | undefined, type = 'text/html'): AppEnv {
  const ASSETS = {
    fetch: async (req: Request) => {
      if (req.headers.get('if-none-match') === '"abc"') return new Response(null, { status: 304 });
      return new Response(req.method === 'HEAD' ? null : PAGE, {
        headers: { 'content-type': type, etag: '"abc"' },
      });
    },
  };
  const CF_VERSION = build ? { id: build, tag: '', timestamp: '' } : undefined;
  return { ...(env as AppEnv), CF_VERSION, ASSETS } as unknown as AppEnv;
}

describe('build id', () => {
  it('sets the header and the meta tag from the version id', async () => {
    const res = await app.request(
      `${ORIGIN}/login`,
      { headers: { accept: 'text/html' } },
      appEnv('v-123'),
    );
    expect(res.headers.get('x-passbook-build')).toBe('v-123');
    expect(await res.text()).toContain('<meta name="passbook-build" content="v-123"></head>');
  });

  it('adds nothing without a version id or to a non-HTML asset', async () => {
    const none = await app.request(`${ORIGIN}/login`, {}, appEnv(undefined));
    expect(none.headers.has('x-passbook-build')).toBe(false);
    expect(await none.text()).not.toContain('passbook-build');
    const js = await app.request(`${ORIGIN}/login`, {}, appEnv('v-1', 'text/javascript'));
    expect(await js.text()).not.toContain('passbook-build');
  });

  it('answers a conditional request after a build change with 200 and the new meta', async () => {
    const res = await app.request(
      `${ORIGIN}/login`,
      { headers: { 'if-none-match': '"abc"' } },
      appEnv('v-new'),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('content="v-new"');
    expect(res.headers.get('etag')).toBe('W/"abc-v-new"');
  });

  it('keeps the header on HEAD and drops an unsafe version id', async () => {
    const head = await app.request(`${ORIGIN}/login`, { method: 'HEAD' }, appEnv('v-1'));
    expect(head.status).toBe(200);
    expect(head.headers.get('x-passbook-build')).toBe('v-1');
    const bad = await app.request(`${ORIGIN}/login`, {}, appEnv('"><script>'));
    expect(bad.headers.has('x-passbook-build')).toBe(false);
    expect(await bad.text()).not.toContain('passbook-build');
  });

  it('sets the header on a response with immutable headers', async () => {
    const hono = new Hono<AppBindings>();
    hono.use('*', requestContext({ stores: fakeAuth(ORIGIN).stores }));
    hono.get('/r', () => Response.redirect(`${ORIGIN}/y`, 302));
    const res = await hono.request(`${ORIGIN}/r`, {}, appEnv('v-1'));
    expect(res.status).toBe(302);
    expect(res.headers.get('x-passbook-build')).toBe('v-1');
  });

  it('leaves a WebSocket upgrade untouched', async () => {
    const hono = new Hono<AppBindings>();
    hono.use('*', requestContext({ stores: fakeAuth(ORIGIN).stores }));
    hono.get('/ws', () => {
      const pair = new WebSocketPair();
      pair[1].accept();
      return new Response(null, { status: 101, webSocket: pair[0] });
    });
    const res = await hono.request(
      `${ORIGIN}/ws`,
      { headers: { upgrade: 'websocket' } },
      appEnv('v-1'),
    );
    expect(res.status).toBe(101);
    expect(res.webSocket).not.toBeNull();
    expect(res.headers.has('x-passbook-build')).toBe(false);
  });

  it('strips Range and If-Range before fetching the shell', async () => {
    const seen: Headers[] = [];
    const e = appEnv('v-1');
    (e as { ASSETS: unknown }).ASSETS = {
      fetch: async (req: Request) => {
        seen.push(req.headers);
        return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
      },
    };
    const res = await app.request(
      `${ORIGIN}/login`,
      { headers: { range: 'bytes=0-9', 'if-range': '"abc"' } },
      e,
    );
    expect(res.status).toBe(200);
    expect(seen[0]?.has('range')).toBe(false);
    expect(seen[0]?.has('if-range')).toBe(false);
  });

  it('puts the support code in the base log fields', async () => {
    const bases: Record<string, unknown>[] = [];
    const logged = new Hono<AppBindings>();
    logged.use(
      '*',
      requestContext({
        stores: fakeAuth(ORIGIN).stores,
        logger: (base) => {
          bases.push(base);
          return createLogger(base);
        },
      }),
    );
    logged.get('/x', (c) => c.text('ok'));
    await logged.request(`${ORIGIN}/x`, { headers: { 'cf-ray': 'abc123-SEA' } }, appEnv('v-1'));
    expect(bases[0]).toMatchObject({
      requestId: 'abc123-SEA',
      supportCode: supportCode('abc123-SEA'),
    });
  });
});
