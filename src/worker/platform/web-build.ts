import { WEB_BUILD_HEADER, WEB_BUILD_META } from '../../shared/web-build.ts';
import type { AppEnv } from './env.ts';
import type { Logger } from './log.ts';

export { WEB_BUILD_HEADER };

const META = new RegExp(`<meta name="${WEB_BUILD_META}" content="([0-9a-f]{12})"`);

/** Present from the first call; `id` fills in when a 200 shell was read (stays unset where it has none: dev, tests). `retryAt` is set while a failed read cools down. */
type Read = { id?: string | undefined; retryAt?: number | undefined };
const reads = new WeakMap<object, Read>();

/** After a failed read the asset layer is left alone this long. */
export const WEB_BUILD_COOLDOWN_MS = 60_000;

/**
 * The web build's id as far as this isolate knows it; never waits. The first call starts the read of
 * the shell (handed to `hold`, normally waitUntil) and answers undefined; a 200 shell is remembered
 * even without an id. A failed read is logged once and not tried again for a minute.
 */
export function webBuildId(
  env: AppEnv,
  origin: string,
  log: Logger,
  hold: (read: Promise<unknown>) => void,
  now: number,
): string | undefined {
  const assets = env.ASSETS as AppEnv['ASSETS'] | undefined;
  if (!assets) return undefined;
  const seen = reads.get(assets);
  if (seen && (seen.retryAt === undefined || now < seen.retryAt)) return seen.id;
  const pending: Read = {};
  reads.set(assets, pending);
  const fail = (extra: Record<string, unknown>) => {
    pending.retryAt = now + WEB_BUILD_COOLDOWN_MS;
    log.warn('assets.web_build_failed', { code: 'ASSET_FETCH_FAILED', ...extra });
  };
  hold(
    assets
      .fetch(new Request(new URL('/', origin)))
      .then(async (res) => {
        if (!res.ok) return fail({ status: res.status });
        pending.id = META.exec(await res.text())?.[1];
      })
      .catch((error: unknown) => fail({ error })),
  );
  return undefined;
}

/** A JSON API write or non-scan response nothing caches: the page compares its id with the one it loaded. */
export function carriesWebBuild(method: string, path: string, res: Response): boolean {
  if (method === 'GET' || method === 'HEAD') return false;
  if (!path.startsWith('/api/') || path.startsWith('/api/v1/scan/') || res.status === 101) {
    return false;
  }
  if (!(res.headers.get('content-type') ?? '').includes('json')) return false;
  const cache = res.headers.get('cache-control') ?? '';
  return !/\bpublic\b|\bs-maxage=[1-9]|\bmax-age=[1-9]/.test(cache);
}
