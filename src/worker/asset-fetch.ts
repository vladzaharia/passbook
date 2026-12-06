import type { Context } from 'hono';
import type { AppBindings } from './platform/context.ts';

/**
 * One read from the asset layer, tried again once when it throws or answers 5xx. A page loads a few
 * hundred chunks through the Worker, so a rare asset-layer failure would otherwise break most page
 * loads after a deploy.
 */
export async function assetFetch(
  c: Context<AppBindings>,
  request: Request = c.req.raw,
): Promise<Response> {
  const once = c.req.method !== 'GET' && c.req.method !== 'HEAD';
  for (let attempt = once ? 2 : 1; ; attempt++) {
    let failure: unknown;
    try {
      const res = await c.env.ASSETS.fetch(request);
      if (res.status < 500) return res;
      if (attempt === 2) {
        const headers = new Headers(res.headers);
        headers.set('cache-control', 'no-store');
        return new Response(res.body, { status: res.status, headers });
      }
      await res.body?.cancel();
      failure = new Error(`asset layer answered ${res.status}`);
    } catch (error) {
      if (attempt === 2) throw error;
      failure = error;
    }
    c.var.log?.warn('assets.fetch_retry', {
      code: 'ASSET_FETCH_FAILED',
      path: c.req.path.slice(0, 255),
      error: failure,
    });
  }
}
