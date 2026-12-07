import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { FakeScreenArtStore, fakeImages, jpegLike, webp } from './test-fakes.ts';

const order: string[] = [];

vi.mock('../../platform/auth.ts', async (original) => ({
  ...(await original<typeof import('../../platform/auth.ts')>()),
  requireCaller: () => async (_c: unknown, next: () => Promise<void>) => {
    order.push('auth');
    await next();
  },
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

async function harness(options: { store?: FakeScreenArtStore; bound?: boolean } = {}) {
  // Setup files load the platform modules first; a fresh graph picks up the mocks above.
  vi.resetModules();
  const { createRouter } = await import('../../platform/openapi.ts');
  const { registerPosterUpload } = await import('./routes-posters.ts');
  const store = options.store ?? new FakeScreenArtStore();
  const { images, calls } = fakeImages({ out: OUT });
  const router = createRouter({ bodyLimit: false });
  registerPosterUpload(router, {
    auth: { human: true } as never,
    principal: () => ({ orgId: 'org-1', actor: { type: 'user', id: 'u1' } }),
    store: () => store,
    images: () => (options.bound === false ? undefined : images),
  });
  const app = new Hono();
  // Errors cross the module reset above, so the test reads their own status and code.
  router.onError((e, c) => {
    const { status = 500, code } = e as { status?: number; code?: string };
    return c.json({ code }, status as never);
  });
  app.route('/', router);
  const post = (body: BodyInit) =>
    app.request('/posters?name=Lobby&fx=50&fy=50', { method: 'POST', body });
  return { post, store, calls };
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
});
