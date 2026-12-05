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

function appEnv(build: string | undefined, type = 'text/html'): AppEnv {
  const ASSETS = { fetch: async () => new Response(PAGE, { headers: { 'content-type': type } }) };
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
