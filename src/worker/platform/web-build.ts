import type { AppEnv } from './env.ts';
import type { Logger } from './log.ts';

/** The id of the web build the shell carries (vite.config.ts webBuildMeta). */
export const WEB_BUILD_HEADER = 'x-passbook-web';
const META = /<meta name="passbook-web" content="([0-9a-f]{12})"/;
const reads = new WeakMap<object, Promise<string | undefined>>();

/**
 * The web build's id, read once per asset binding from the shell. Undefined where the shell has no
 * id (dev server, tests) or cannot be read; a failed read is tried again on the next request.
 */
export function webBuildId(env: AppEnv, origin: string, log: Logger): Promise<string | undefined> {
  const known = reads.get(env.ASSETS);
  if (known !== undefined) return known;
  const read = env.ASSETS.fetch(new Request(new URL('/', origin)))
    .then(async (res) => (res.ok ? META.exec(await res.text())?.[1] : undefined))
    .catch((error: unknown) => {
      log.warn('assets.web_build_failed', { code: 'ASSET_FETCH_FAILED', error });
      return undefined;
    });
  reads.set(env.ASSETS, read);
  void read.then((id) => id === undefined && reads.delete(env.ASSETS));
  return read;
}

/** A JSON API response nothing caches: the page compares its id with the one it loaded. */
export function carriesWebBuild(path: string, res: Response): boolean {
  if (!path.startsWith('/api/') || res.status === 101) return false;
  if (!(res.headers.get('content-type') ?? '').includes('json')) return false;
  const cache = res.headers.get('cache-control') ?? '';
  return !/\bpublic\b|\bs-maxage=[1-9]|\bmax-age=[1-9]/.test(cache);
}
