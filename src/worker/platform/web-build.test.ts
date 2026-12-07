import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { type AppBindings, requestContext } from './context.ts';
import type { AppEnv } from './env.ts';

const ORIGIN = 'https://wallet.test';
const shell = (id?: string) =>
  `<html><head>${id ? `<meta name="passbook-web" content="${id}">` : ''}</head></html>`;

function appEnv(html: string, reads: string[] = []): AppEnv {
  const ASSETS = {
    fetch: async (req: Request) => {
      reads.push(new URL(req.url).pathname);
      return new Response(html, { headers: { 'content-type': 'text/html' } });
    },
  };
  return { ...(env as AppEnv), ASSETS } as unknown as AppEnv;
}

function app() {
  const hono = new Hono<AppBindings>();
  hono.use('*', requestContext({ stores: fakeAuth(ORIGIN).stores }));
  hono.get('/api/v1/x', (c) => c.json({ ok: true }));
  hono.get('/api/v1/cached', (c) => {
    c.header('cache-control', 'public, max-age=60');
    return c.json({ ok: true });
  });
  hono.get('/api/v1/text', (c) => c.text('ok'));
  hono.get('/login', (c) => c.json({ ok: true }));
  return hono;
}

describe('web build header', () => {
  it('is on a non-cacheable JSON API response, read once from the shell', async () => {
    const reads: string[] = [];
    const e = appEnv(shell('0123456789ab'), reads);
    const a = app();
    for (let i = 0; i < 2; i++) {
      const res = await a.request(`${ORIGIN}/api/v1/x`, {}, e);
      expect(res.headers.get('x-passbook-web')).toBe('0123456789ab');
    }
    expect(reads).toEqual(['/']);
  });

  it('is absent on cacheable, non-JSON and non-API responses', async () => {
    const e = appEnv(shell('0123456789ab'));
    const a = app();
    for (const path of ['/api/v1/cached', '/api/v1/text', '/login']) {
      const res = await a.request(`${ORIGIN}${path}`, {}, e);
      expect(res.headers.has('x-passbook-web')).toBe(false);
    }
  });

  it('is absent when the shell has no id, and when the shell cannot be read', async () => {
    const none = await app().request(`${ORIGIN}/api/v1/x`, {}, appEnv(shell()));
    expect(none.headers.has('x-passbook-web')).toBe(false);
    const broken = appEnv(shell('0123456789ab'));
    (broken as { ASSETS: unknown }).ASSETS = {
      fetch: async () => {
        throw new Error('down');
      },
    };
    const res = await app().request(`${ORIGIN}/api/v1/x`, {}, broken);
    expect(res.status).toBe(200);
    expect(res.headers.has('x-passbook-web')).toBe(false);
  });
});
