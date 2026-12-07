import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { FakeScreenArtStore, fakeHooks, fakeImages, jpegLike, webp } from './test-fakes.ts';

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

// SA1 declares the key scope `screen-art:write` with its opt-in; any scope that exercises the capability registers here.
const guard = {
  scope: 'scanning:write',
  capability: 'scanning:manage',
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
  const { hooks, audit, mail } = fakeHooks();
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
  const post = (body: BodyInit) =>
    app.request('/posters?name=Lobby&fx=50&fy=50', { method: 'POST', body });
  return { post, store, calls, audit, mail };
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
    const { post, audit } = await harness();
    await post(jpegLike());
    await post(jpegLike());
    expect(audit).toHaveLength(1);
  });

  it('refuses to register a weaker guard', async () => {
    for (const auth of [
      { human: true },
      { scope: 'scanning:write', capability: 'scanning:manage' },
      { scope: 'scanning:write', feature: { key: 'scanning.display', testWaived: true } },
      {
        scope: 'scanning:write',
        capability: 'scanning:manage',
        feature: { key: 'scanning.display' },
      },
    ])
      await expect(harness({ auth: auth as never })).rejects.toThrow('scanning:manage');
  });
});
