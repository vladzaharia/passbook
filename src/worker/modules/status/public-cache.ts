import type { Context } from 'hono';
import { PATHS } from '../../../shared/developers.ts';
import type { AppBindings } from '../../platform/context.ts';

/**
 * The public status answers from Cloudflare's cache for 30 seconds, so a crowd on the page never runs the platform
 * probes more than once per colo per half minute. Only a 2xx answer is stored.
 */
export async function cachedPublic(
  c: Context<AppBindings>,
  build: () => Promise<Response>,
): Promise<Response> {
  const { origin, pathname } = new URL(c.req.url);
  // Same normalisation as the route match, so /status.json/ and /status.json// share one entry.
  const key = new Request(`${origin}${pathname.replace(/\/+$/, '') || '/'}`, { method: 'GET' });
  const hit = await caches.default.match(key);
  const res = hit ?? (await build());
  if (!hit && res.ok) {
    const put = caches.default.put(key, res.clone());
    try {
      c.executionCtx.waitUntil(put);
    } catch {
      // No execution context (tests): wait for it here.
      await put;
    }
  }
  return c.req.method === 'HEAD' ? new Response(null, res) : res;
}

/**
 * Drops the public status page and its JSON from this colo's cache, so a withdrawn or edited note leaves it at once
 * here; other colos follow within the cache's 30 seconds. Best effort: a failure is logged, never raised.
 */
export async function purgePublicStatus(c: Context<AppBindings>): Promise<void> {
  try {
    const origin = new URL(c.req.url).origin;
    await Promise.all(
      [PATHS.status, PATHS.statusJson].map((p) =>
        caches.default.delete(new Request(`${origin}${p}`, { method: 'GET' })),
      ),
    );
  } catch (error) {
    c.var.log.error('status.public_purge_failed', { code: 'STATUS_PURGE_FAILED', error });
  }
}
