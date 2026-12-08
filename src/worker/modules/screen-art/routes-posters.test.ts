import { type Context, Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { FakeScreenArtStore, fakeHooks, fakeImages, jpegLike, webp } from './test-fakes.ts';

const order: string[] = [];

vi.mock('../../platform/auth.ts', async (original) => ({
  ...(await original<typeof import('../../platform/auth.ts')>()),
  verifiedScopeOf: () => 'screen-art:write',
  requireCaller: () => async (c: Context, next: () => Promise<void>) => {
    if (c.req.header('x-test-deny')) throw Object.assign(new Error('no'), { status: 401 });
    order.push('auth');
    const mode = c.req.header('x-test-mode') ?? 'live';
    const who = c.req.header('x-test-who') ?? 'manager';
    const keyOrg = c.req.header('x-test-key-org');
    c.set(
      'auth',
      who === 'key'
        ? {
            kind: 'api_key',
            orgId: keyOrg === 'none' ? null : (keyOrg ?? 'org-1'),
            scopes: ['screen-art:write'],
            mode,
          }
        : { kind: 'session', roles: [who], mode },
    );
    await next();
  },
}));
const authority = vi.fn(async (_c: unknown, auth: { roles?: string[]; kind?: string }) => {
  if (auth.kind !== 'api_key' && !auth.roles?.includes('manager'))
    throw Object.assign(new Error('no'), { status: 403, code: 'FORBIDDEN' });
});
vi.mock('../passes/http.ts', async (original) => ({
  ...(await original<typeof import('../passes/http.ts')>()),
  tenantAuthorityOf: (...args: [unknown, { roles?: string[] }]) => authority(...args),
}));
vi.mock('../../platform/entitlements.ts', async (original) => ({
  ...(await original<typeof import('../../platform/entitlements.ts')>()),
  requireEntitled: async () => {
    order.push('entitled');
  },
}));
vi.mock('../../platform/rate-limit.ts', async (original) => ({
  ...(await original<typeof import('../../platform/rate-limit.ts')>()),
  enforceRateLimit: async () => {
    order.push('rate');
  },
}));
vi.mock('../../platform/service-context.ts', async (original) => ({
  ...(await original<typeof import('../../platform/service-context.ts')>()),
  serviceContext: () => ({
    clock: { now: () => 1000 },
    ids: { id: () => 'art-1', token: () => 't' },
    log: { info() {}, warn() {}, error() {}, debug() {} },
  }),
}));

const OUT = webp({ width: 2560, height: 1440 });

const guard = {
  scope: 'screen-art:write',
  feature: { key: 'scanning.display', testWaived: true },
} as never;

async function harness(
  options: { store?: FakeScreenArtStore; bound?: boolean; auth?: never } = {},
) {
  // Setup files load the platform modules first; a fresh graph picks up the mocks above.
  vi.resetModules();
  const { createRouter } = await import('../../platform/openapi.ts');
  const { registerPosterUpload } = await import('./routes-posters.ts');
  const store = options.store ?? new FakeScreenArtStore();
  const { images, calls } = fakeImages({ out: OUT });
  const { hooks, mail } = fakeHooks();
  const router = createRouter({ bodyLimit: false });
  registerPosterUpload(router, {
    auth: options.auth ?? guard,
    principal: () => ({ orgId: 'org-1', actor: { type: 'user', id: 'u1' } }),
    store: () => store,
    images: () => (options.bound === false ? undefined : images),
    hooks: () => hooks,
  });
  const app = new Hono();
  // Errors cross the module reset above, so the test reads their own status and code.
  router.onError((e, c) => {
    const { status = 500, code } = e as { status?: number; code?: string };
    return c.json({ code }, status as never);
  });
  app.route('/', router);
  const post = (body: Uint8Array, headers: Record<string, string> = {}) =>
    app.request('/posters?name=Lobby&fx=50&fy=50', {
      method: 'POST',
      body,
      headers: { 'content-type': 'image/jpeg', 'content-length': String(body.length), ...headers },
    });
  const postStream = (body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
    app.request('/posters?name=Lobby&fx=50&fy=50', {
      method: 'POST',
      body,
      headers: { 'content-type': 'image/jpeg', ...headers },
      duplex: 'half',
    } as RequestInit);
  return { post, postStream, store, calls, mail };
}

describe('POST /posters', () => {
  it('checks the entitlement and the rate limit before the pipeline, then answers 201 and 200', async () => {
    order.length = 0;
    const { post, calls } = await harness();
    const first = await post(jpegLike());
    expect(first.status).toBe(201);
    expect(order).toEqual(['auth', 'entitled', 'rate']);
    expect(calls.info).toBe(1);
    expect((await post(jpegLike())).status).toBe(200);
  });

  it('refuses a full org before reading the body', async () => {
    const store = new FakeScreenArtStore();
    for (let i = 0; i < 30; i++) store.seed('org-1', 'poster', `${i}`.padStart(64, '0'));
    const { post, calls } = await harness({ store });
    const response = await post(jpegLike());
    expect(response.status).toBe(409);
    expect(calls.info).toBe(0);
  });

  it('is 503 without the binding', async () => {
    const { post } = await harness({ bound: false });
    expect((await post(jpegLike())).status).toBe(503);
  });

  it('maps an oversize body to 413', async () => {
    const { post } = await harness();
    const response = await post(new Uint8Array(9 * 1024 * 1024));
    expect(response.status).toBe(413);
  });

  it('records the audit on a stored upload and not on a repeat', async () => {
    const { post, store } = await harness();
    await post(jpegLike());
    await post(jpegLike());
    expect(store.audit).toHaveLength(1);
  });

  it('refuses to register a weaker guard', async () => {
    for (const auth of [
      { human: true },
      { scope: 'screen-art:write' },
      { scope: 'screen-art:write', feature: { key: 'scanning.display' } },
    ])
      await expect(harness({ auth: auth as never })).rejects.toThrow('screen-art:write');
  });

  it('posters: write needs the screen-art:write scope', async () => {
    await expect(
      harness({ auth: { ...(guard as object), scope: 'scanning:write' } as never }),
    ).rejects.toThrow('screen-art:write');
  });

  it('posters: Live mode only, for a session and for a key', async () => {
    order.length = 0;
    const { post, calls } = await harness();
    const refused = await post(jpegLike(), { 'x-test-mode': 'test' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ code: 'SCREEN_ART_LIVE_ONLY' });
    expect(order).toEqual(['auth']);
    expect(calls.info).toBe(0);
  });

  it('posters: body read after the checks, length required', async () => {
    const reads = vi.fn();
    // highWaterMark 0: the runtime pulls only when a reader asks.
    const stream = () =>
      new ReadableStream<Uint8Array>(
        {
          pull() {
            reads();
          },
        },
        { highWaterMark: 0 },
      );
    const { postStream } = await harness();
    const denied = await postStream(stream(), { 'x-test-deny': '1' });
    expect(denied.status).toBe(401);
    const noLength = await postStream(stream());
    expect(noLength.status).toBe(411);
    expect(reads).not.toHaveBeenCalled();
  });

  it('posters: a missing or oversize Content-Length is refused', async () => {
    const { post } = await harness();
    expect((await post(jpegLike(), { 'content-length': '' })).status).toBe(411);
    expect((await post(jpegLike(), { 'content-length': String(9 * 1024 * 1024) })).status).toBe(
      413,
    );
  });

  it('posters: a body longer than its declared length is cut off at the cap', async () => {
    let pulls = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const { postStream } = await harness();
    const response = await postStream(stream, { 'content-length': '100' });
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(12);
  });

  it('posters: only a manager session or a key of this org writes', async () => {
    const { post } = await harness();
    const member = await post(jpegLike(), { 'x-test-who': 'member' });
    expect(member.status).toBe(403);
    expect((await post(jpegLike(), { 'x-test-who': 'manager' })).status).toBe(201);
    expect((await post(jpegLike(), { 'x-test-who': 'key' })).status).toBe(200);
    for (const keyOrg of ['org-2', 'none']) {
      const refused = await post(jpegLike(), { 'x-test-who': 'key', 'x-test-key-org': keyOrg });
      expect(refused.status).toBe(403);
    }
  });

  it('posters: a refused writer never has its body read', async () => {
    const reads = vi.fn();
    // highWaterMark 0: the runtime pulls only when a reader asks.
    const stream = new ReadableStream<Uint8Array>(
      {
        pull() {
          reads();
        },
      },
      { highWaterMark: 0 },
    );
    const { postStream } = await harness();
    const response = await postStream(stream, { 'x-test-who': 'member', 'content-length': '10' });
    expect(response.status).toBe(403);
    expect(reads).not.toHaveBeenCalled();
  });

  it('posters: declared type must match', async () => {
    const { post } = await harness();
    for (const headers of [
      { 'content-type': 'image/png' },
      { 'content-type': 'image/jpeg; charset=binary' },
      { 'content-type': '' },
    ]) {
      const response = await post(jpegLike(), headers);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ code: 'IMAGE_FORMAT' });
    }
  });
});
