import { WEB_BUILD_HEADER, WEB_BUILD_META } from '../../shared/web-build.ts';
import type { AppEnv } from './env.ts';
import type { Logger } from './log.ts';

export { WEB_BUILD_HEADER };

const META = new RegExp(`<meta name="${WEB_BUILD_META}" content="([0-9a-f]{12})"`);

/** Present from the first call; `id` fills in when a 200 shell was read (stays unset where it has none: dev, tests). */
type Read = { id?: string | undefined };
const reads = new WeakMap<object, Read>();

/**
 * The web build's id as far as this isolate knows it; never waits. The first call starts the read of
 * the shell (handed to `hold`, normally waitUntil) and answers undefined; a 200 shell is remembered
 * even without an id. A failed read is logged and tried again by a later call.
 */
export function webBuildId(
  env: AppEnv,
  origin: string,
  log: Logger,
  hold: (read: Promise<unknown>) => void,
): string | undefined {
  const assets = env.ASSETS as AppEnv['ASSETS'] | undefined;
  if (!assets) return undefined;
  const seen = reads.get(assets);
  if (seen) return seen.id;
  const pending: Read = {};
  reads.set(assets, pending);
  hold(
    assets
      .fetch(new Request(new URL('/', origin)))
      .then(async (res) => {
        if (!res.ok) {
          log.warn('assets.web_build_failed', { code: 'ASSET_FETCH_FAILED', status: res.status });
          reads.delete(assets);
          return;
        }
        pending.id = META.exec(await res.text())?.[1];
      })
      .catch((error: unknown) => {
        log.warn('assets.web_build_failed', { code: 'ASSET_FETCH_FAILED', error });
        reads.delete(assets);
      }),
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
