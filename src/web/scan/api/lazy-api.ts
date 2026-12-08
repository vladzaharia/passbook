import type { ScanApi } from './scan-api.ts';
import type { ScanApiDeps } from './scan-api-support.ts';

type Load = () => Promise<ScanApi>;

/** Never a thenable or a symbol hook: awaiting the client or a namespace must not call through. */
const opaque = (key: PropertyKey): key is symbol => typeof key === 'symbol' || key === 'then';

/**
 * The proxy for a call at `path`: a method on the client, or on one of its namespaces (`tagJobs`).
 * One proxy per path, so `api.tagJobs` keeps its identity across renders.
 */
function lazyAt(load: Load, cache: Map<string, unknown>, path: readonly string[]): unknown {
  const id = path.join('\0');
  let proxy = cache.get(id);
  if (proxy) return proxy;
  proxy = new Proxy(() => undefined, {
    get: (_target, key) => (opaque(key) ? undefined : lazyAt(load, cache, [...path, key])),
    apply: (_target, _this, args: unknown[]) =>
      load().then((client) => {
        const owner = path
          .slice(0, -1)
          .reduce<object>((o, k) => Reflect.get(o, k) as object, client);
        return Reflect.apply(Reflect.get(owner, path.at(-1) as string), owner, args);
      }),
  });
  cache.set(id, proxy);
  return proxy;
}

/** Pairing paints first; the typed client and its wire schemas load when the first call starts. */
export function createLazyScanApi(deps: ScanApiDeps): ScanApi {
  let loading: Promise<ScanApi> | null = null;
  const instance = () =>
    (loading ??= import('./scan-api.ts').then((module) => module.createScanApi(deps)));
  // The first scan must not wait for a chunk: load it right after the first paint.
  setTimeout(() => void instance().catch(() => undefined), 0);
  const cache = new Map<string, unknown>();
  return new Proxy({} as ScanApi, {
    get: (_target, key) => (opaque(key) ? undefined : lazyAt(instance, cache, [key])),
  });
}
