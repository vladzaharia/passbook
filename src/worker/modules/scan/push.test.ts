import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { all, first, run } from '../../platform/db.ts';
import { toBase64Url } from '../../platform/ids.ts';
import { createScannerStore } from './auth-store.ts';
import {
  body,
  type Device,
  type Hdrs,
  kit,
  makeHelpSession,
  raiseBody,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { seal } from './repo-push.ts';
import { STAFF_MAX_MS } from './staff-limits.ts';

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
const pending: Promise<unknown>[] = [];
const exec = {
  waitUntil: (p: Promise<unknown>) => void pending.push(p),
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;
const flush = async () => {
  await Promise.all(pending.splice(0));
};
function send(method: 'PUT' | 'DELETE' | 'POST', headers: Hdrs, path: string, body?: unknown) {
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
      exec,
    ),
  );
}

/** Raises help, then lets the background pushes finish. */
async function raise(h: Hdrs) {
  const res = await send('POST', h, '/help', raiseBody());
  await flush();
  return res;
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

const subscribe = async (d: Device, host = 'p.push.services.mozilla.com') =>
  send('PUT', d.headers as Hdrs, '/push', await sub(host));

function stubPush(status: number | ((url: string) => number)) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith('https://cloudflare-dns.com/dns-query'))
      return new Response(JSON.stringify({ Answer: [{ type: 1, data: '93.184.216.34' }] }));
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
    const row = await first<{ ciphertext: ArrayBuffer }>(
      kit.env.DB,
      'SELECT ciphertext FROM scan_push_subscriptions WHERE scanner_id = ?',
      [s.first.id],
    );
    expect(
      new TextDecoder().decode(Uint8Array.from((row?.ciphertext as unknown as number[]) ?? [])),
    ).not.toContain('mozilla');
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
    await subscribe(desk, 'a.push.services.mozilla.com');
    await subscribe(doorOnly, 'b.push.services.mozilla.com');
    await subscribe(other.first, 'c.push.services.mozilla.com');
    await subscribe(s.first, 'd.push.services.mozilla.com');
    const calls = stubPush(201);
    expect((await raise(s.first.headers as Hdrs)).status).toBe(200);
    expect(calls.map((c) => new URL(c.url).host)).toEqual(['a.push.services.mozilla.com']);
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

describe('push reaches only a binding that stands', () => {
  it('skips a device whose person changed since sign-in, and one idle too long', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await s.device('scan');
    const staff = await s.bind(desk, 'desk');
    await subscribe(desk);
    const calls = stubPush(201);
    await run(kit.env.DB, 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = ?', [
      staff.id,
    ]);
    await raise(s.first.headers as Hdrs);
    expect(calls).toEqual([]);
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?) WHERE id = ?',
      [staff.id, desk.id],
    );
    await run(kit.env.DB, 'UPDATE scanners SET staff_seen_at = 1 WHERE id = ?', [desk.id]);
    await raise(s.first.headers as Hdrs);
    expect(calls).toEqual([]);
  });

  it('stops at the sign-in lifetime when no end is set, and not a ms before', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    await subscribe(desk);
    const calls = stubPush(201);
    const now = kit.clock.now();
    const at = (since: number) =>
      run(
        kit.env.DB,
        'UPDATE scanners SET staff_until = NULL, staff_since = ?, staff_seen_at = ? WHERE id = ?',
        [since, now, desk.id],
      );
    await at(now - STAFF_MAX_MS - 1);
    await raise(s.first.headers as Hdrs);
    expect(calls).toEqual([]);
    await at(now - STAFF_MAX_MS);
    await raise(s.first.headers as Hdrs);
    expect(calls.length).toBe(1);
  });
});

const rowOf = (scannerId: string) =>
  first<{ id: string; org_id: string; failures: number }>(
    kit.env.DB,
    'SELECT id, org_id, failures FROM scan_push_subscriptions WHERE scanner_id = ?',
    [scannerId],
  );

async function deskIn(s: Awaited<ReturnType<typeof makeHelpSession>>, host?: string) {
  const desk = await s.device('scan');
  await s.bind(desk, 'desk');
  await subscribe(desk, host);
  return desk;
}

describe('push endpoints', () => {
  it('refuses a host that is not a push service at subscribe', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    for (const host of [
      'evil.example.test',
      'push.services.mozilla.com.evil.test',
      'wallet.test',
      'fcm.googleapis.com.evil.test',
    ]) {
      const res = await subscribe(s.first, host);
      expect(res.status, host).toBe(422);
    }
    expect((await subscribe(s.first, 'fcm.googleapis.com')).status).toBe(200);
    expect((await subscribe(s.first, 'x.notify.windows.com')).status).toBe(200);
    expect((await subscribe(s.first, 'web.push.apple.com')).status).toBe(200);
  });

  it('does not post to a stored foreign host', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await deskIn(s);
    const row = await rowOf(desk.id);
    const ring = await loadKekRing(kit.env);
    const sealed = await seal(
      ring,
      row?.id ?? '',
      row?.org_id ?? '',
      JSON.stringify({
        endpoint: 'https://wallet.test/api/v1/admin',
        keys: { p256dh: 'p', auth: 'a' },
      }),
    );
    await run(
      kit.env.DB,
      'UPDATE scan_push_subscriptions SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ? WHERE id = ?',
      [sealed.kekVersion, sealed.iv, sealed.wrappedDek, sealed.ciphertext, row?.id],
    );
    const calls = stubPush(201);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await raise(s.first.headers as Hdrs)).status).toBe(200);
    const lines = warn.mock.calls.map(([line]) => String(line));
    warn.mockRestore();
    expect(calls).toEqual([]);
    expect((await rowOf(desk.id))?.failures).toBe(1);
    expect(lines.some((line) => line.includes('"scan.push.send_failed"'))).toBe(true);
  });

  it('does not follow a redirect to a platform host', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await deskIn(s);
    const urls: string[] = [];
    // Like the runtime: follows a redirect unless the caller asked for 'manual'.
    const fake = async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const u = String(url);
      urls.push(u);
      if (u.startsWith('https://cloudflare-dns.com/'))
        return new Response(JSON.stringify({ Answer: [{ type: 1, data: '93.184.216.34' }] }));
      if (u.startsWith('https://wallet.test/')) return new Response(null, { status: 201 });
      const redirect = new Response(null, {
        status: 307,
        headers: { location: 'https://wallet.test/api' },
      });
      return init?.redirect === 'manual' ? redirect : fake('https://wallet.test/api', init);
    };
    globalThis.fetch = fake as typeof fetch;
    expect((await raise(s.first.headers as Hdrs)).status).toBe(200);
    expect(urls.filter((u) => u.includes('wallet.test'))).toEqual([]);
    expect((await rowOf(desk.id))?.failures).toBe(1);
  });

  it('does not hold the help raise while a push service hangs', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    await deskIn(s);
    let release: (r: Response) => void = () => undefined;
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).startsWith('https://cloudflare-dns.com/'))
        return new Response(JSON.stringify({ Answer: [{ type: 1, data: '93.184.216.34' }] }));
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    }) as typeof fetch;
    const res = await Promise.race([
      send('POST', s.first.headers as Hdrs, '/help', raiseBody()),
      new Promise<'stalled'>((r) => setTimeout(() => r('stalled'), 1500)),
    ]);
    release(new Response(null, { status: 201 }));
    await flush();
    expect(res).not.toBe('stalled');
    expect((res as Response).status).toBe(200);
  });
});

describe('push rows', () => {
  it('still reaches the device after it subscribes again', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await deskIn(s, 'old.push.services.mozilla.com');
    await subscribe(desk, 'new.push.services.mozilla.com');
    const calls = stubPush(201);
    expect((await raise(s.first.headers as Hdrs)).status).toBe(200);
    expect(calls.map((c) => new URL(c.url).host)).toEqual(['new.push.services.mozilla.com']);
  });

  it('lets the others send when one row cannot be read', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const bad = await deskIn(s, 'bad.push.services.mozilla.com');
    await deskIn(s, 'good1.push.services.mozilla.com');
    await deskIn(s, 'good2.push.services.mozilla.com');
    await run(
      kit.env.DB,
      "UPDATE scan_push_subscriptions SET ciphertext = X'00' WHERE scanner_id = ?",
      [bad.id],
    );
    const calls = stubPush(201);
    expect((await raise(s.first.headers as Hdrs)).status).toBe(200);
    expect(calls.map((c) => new URL(c.url).host).sort()).toEqual([
      'good1.push.services.mozilla.com',
      'good2.push.services.mozilla.com',
    ]);
    expect((await rowOf(bad.id))?.failures).toBe(1);
  });
});

describe('push and sign-out', () => {
  it('drops the subscription when the person signs out of the device', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const desk = await deskIn(s);
    expect(await rowOf(desk.id)).not.toBeNull();
    const res = await send('DELETE', desk.headers as Hdrs, '/staff');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await rowOf(desk.id)).toBeNull();
  });
});
