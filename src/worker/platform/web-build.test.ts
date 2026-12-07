import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { type AppBindings, requestContext } from './context.ts';
import type { AppEnv } from './env.ts';

const ORIGIN = 'https://wallet.test';
const shell = (id?: string) =>
  `<html><head>${id ? `<meta name="passbook-web" content="${id}">` : ''}</head></html>`;

function appEnv(html: string, reads: string[] = [], status = 200): AppEnv {
  const ASSETS = {
    fetch: async (req: Request) => {
      reads.push(new URL(req.url).pathname);
      return new Response(html, { status, headers: { 'content-type': 'text/html' } });
    },
  };
  return { ...(env as AppEnv), ASSETS } as unknown as AppEnv;
}

function app(clock?: { now(): number }) {
  const hono = new Hono<AppBindings>();
  hono.use('*', requestContext({ stores: fakeAuth(ORIGIN).stores, ...(clock ? { clock } : {}) }));
  hono.all('/api/v1/x', (c) => c.json({ ok: true }));
  hono.all('/api/v1/scan/actions', (c) => c.json({ ok: true }));
  hono.all('/api/v1/cached', (c) => {
    c.header('cache-control', 'public, max-age=60');
    return c.json({ ok: true });
  });
  hono.all('/api/v1/text', (c) => c.text('ok'));
  hono.all('/login', (c) => c.json({ ok: true }));
  return hono;
}

/** Sends a request with an execution context and lets what it handed to waitUntil finish. */
async function send(a: ReturnType<typeof app>, e: AppEnv, path: string, method = 'POST') {
  const held: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void held.push(p),
    passThroughOnException() {},
  };
  const res = await a.request(
    `${ORIGIN}${path}`,
    { method },
    e,
    ctx as unknown as ExecutionContext,
  );
  await Promise.all(held);
  return res;
}

describe('web build header', () => {
  it('leaves a failing asset layer alone for a minute, then reads again and caches', async () => {
    let t = 1_000_000;
    const a = app({ now: () => t });
    const reads: string[] = [];
    const down = appEnv(shell('0123456789ab'), reads, 503);
    await send(a, down, '/api/v1/x');
    t += 59_000;
    await send(a, down, '/api/v1/x');
    expect(reads).toEqual(['/']);
    t += 2_000;
    await send(a, down, '/api/v1/x');
    expect(reads).toEqual(['/', '/']);
    t += 120_000;
    await send(a, down, '/api/v1/x');
    expect(reads).toEqual(['/', '/', '/']);
  });

  it('never waits for the shell: the first write has no header, later ones do, one read in all', async () => {
    const reads: string[] = [];
    const e = appEnv(shell('0123456789ab'), reads);
    const a = app();
    const first = await send(a, e, '/api/v1/x');
    expect(first.headers.has('x-passbook-web')).toBe(false);
    for (let i = 0; i < 2; i++) {
      const res = await send(a, e, '/api/v1/x');
      expect(res.headers.get('x-passbook-web')).toBe('0123456789ab');
    }
    expect(reads).toEqual(['/']);
  });

  it('is absent on reads, scan routes, cacheable, non-JSON and non-API responses', async () => {
    const e = appEnv(shell('0123456789ab'));
    const a = app();
    await send(a, e, '/api/v1/x');
    const cases: [string, string][] = [
      ['/api/v1/x', 'GET'],
      ['/api/v1/x', 'HEAD'],
      ['/api/v1/scan/actions', 'POST'],
      ['/api/v1/cached', 'POST'],
      ['/api/v1/text', 'POST'],
      ['/login', 'POST'],
    ];
    for (const [path, method] of cases) {
      const res = await send(a, e, path, method);
      expect(res.headers.has('x-passbook-web'), `${method} ${path}`).toBe(false);
    }
  });

  it('remembers a shell without an id: no header, no second read', async () => {
    const reads: string[] = [];
    const e = appEnv(shell(), reads);
    const a = app();
    for (let i = 0; i < 3; i++) {
      const res = await send(a, e, '/api/v1/x');
      expect(res.headers.has('x-passbook-web')).toBe(false);
    }
    expect(reads).toEqual(['/']);
  });

  it('a missing or throwing binding is harmless', async () => {
    const a = app();
    const none = { ...(env as AppEnv), ASSETS: undefined } as unknown as AppEnv;
    expect((await send(a, none, '/api/v1/x')).status).toBe(200);
    const broken = appEnv(shell('0123456789ab'));
    (broken as { ASSETS: unknown }).ASSETS = {
      fetch: async () => {
        throw new Error('down');
      },
    };
    expect((await send(a, broken, '/api/v1/x')).status).toBe(200);
  });
});
