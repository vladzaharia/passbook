import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { toBase64Url } from '../../platform/ids.ts';
import { createScannerStore } from './auth-store.ts';
import {
  body,
  type Device,
  type Hdrs,
  kit,
  makeHelpSession,
  raise,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';

beforeAll(async () => {
  await setupActionFixture();
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
  ])) as CryptoKeyPair;
  const env = kit.env as unknown as Record<string, string>;
  env.VAPID_PUBLIC_KEY = toBase64Url(
    new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer),
  );
  env.VAPID_PRIVATE_KEY = ((await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey)
    .d as string;
});

const origin = 'https://wallet.test';
function send(method: 'PUT' | 'DELETE', headers: Hdrs, path: string, body?: unknown) {
  const app = createApp({
    stores: { ...fakeAuth(origin).stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  const init = { method, headers: { ...headers, 'content-type': 'application/json' } };
  return Promise.resolve(
    app.request(
      `${origin}/api/v1/scan${path}`,
      body === undefined ? init : { ...init, body: JSON.stringify(body) },
      kit.env,
    ),
  );
}

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

async function sub(host: string) {
  const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  return {
    endpoint: `https://${host}/send/${crypto.randomUUID()}`,
    keys: {
      p256dh: toBase64Url(
        new Uint8Array((await crypto.subtle.exportKey('raw', ua.publicKey)) as ArrayBuffer),
      ),
      auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    },
  };
}

const subscribe = async (d: Device, host = 'push.example.test') =>
  send('PUT', d.headers as Hdrs, '/push', await sub(host));

function stubPush(status: number | ((url: string) => number)) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    return new Response(null, { status: typeof status === 'function' ? status(u) : status });
  }) as typeof fetch;
  return calls;
}

describe('push subscriptions', () => {
  it('subscribes, reports state, and unsubscribes', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const res = await subscribe(s.first);
    expect(res.status).toBe(200);
    const state = await body<{ publicKey: string; subscribed: boolean }>(res);
    expect(state.subscribed).toBe(true);
    expect(state.publicKey).toBe((kit.env as unknown as Record<string, string>).VAPID_PUBLIC_KEY);
    const row = await first<{ endpoint_enc: string }>(
      kit.env.DB,
      'SELECT endpoint_enc FROM scan_push_subscriptions WHERE scanner_id = ?',
      [s.first.id],
    );
    expect(row?.endpoint_enc).not.toContain('example.test');
    const off = await body<{ subscribed: boolean }>(
      await send('DELETE', s.first.headers as Hdrs, '/push'),
    );
    expect(off.subscribed).toBe(false);
  });
});

describe('push on a help ring', () => {
  it('reaches responders of the session only, with ids and no names', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    const doorOnly = await s.device('scan');
    await s.bind(doorOnly, 'door');
    const other = await makeHelpSession({ staffRole: 'manager' });
    await subscribe(desk, 'a.example.test');
    await subscribe(doorOnly, 'b.example.test');
    await subscribe(other.first, 'c.example.test');
    await subscribe(s.first, 'd.example.test');
    const calls = stubPush(201);
    expect((await raise(s.first.headers as Hdrs)).status).toBe(200);
    expect(calls.map((c) => new URL(c.url).host)).toEqual(['a.example.test']);
    const h = (calls[0]?.init.headers ?? {}) as Record<string, string>;
    expect(h['content-encoding']).toBe('aes128gcm');
    expect(h.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    const bodyBytes = calls[0]?.init.body as Uint8Array;
    expect(new TextDecoder('latin1').decode(bodyBytes)).not.toMatch(/Popescu|help/);
  });

  it('prunes a subscription the push service reports gone', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    await subscribe(desk);
    stubPush(410);
    expect((await raise(s.first.headers as Hdrs)).status).toBe(200);
    const left = await all(
      kit.env.DB,
      'SELECT id FROM scan_push_subscriptions WHERE scanner_id = ?',
      [desk.id],
    );
    expect(left).toEqual([]);
  });

  it('keeps a subscription on one failure and drops it at five', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    await subscribe(desk);
    stubPush(500);
    for (let i = 0; i < 5; i++) {
      const asker = await s.device('scan');
      await s.bind(asker, 'door');
      await raise(asker.headers as Hdrs);
      const left = await all(
        kit.env.DB,
        'SELECT id FROM scan_push_subscriptions WHERE scanner_id = ?',
        [desk.id],
      );
      expect(left.length).toBe(i < 4 ? 1 : 0);
    }
  });

  it('is off without VAPID keys, and a signed-out device gets nothing', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await s.device('scan');
    const staff = await s.bind(desk, 'desk');
    await subscribe(desk);
    await run(kit.env.DB, 'UPDATE scanners SET staff_id = NULL WHERE id = ?', [desk.id]);
    const calls = stubPush(201);
    await raise(s.first.headers as Hdrs);
    expect(calls).toEqual([]);
    await run(kit.env.DB, 'UPDATE scanners SET staff_id = ? WHERE id = ?', [staff.id, desk.id]);
    const env = kit.env as unknown as Record<string, string | undefined>;
    const saved = env.VAPID_PRIVATE_KEY;
    env.VAPID_PRIVATE_KEY = undefined;
    await raise(s.first.headers as Hdrs);
    env.VAPID_PRIVATE_KEY = saved;
    expect(calls).toEqual([]);
  });
});
