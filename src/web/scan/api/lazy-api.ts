import type { ScanApi } from './scan-api.ts';
import type { ScanApiDeps } from './scan-api-support.ts';

type Load = () => Promise<ScanApi>;

/** A call at `path` on the client: a method on the client, or on one of its namespaces (`tagJobs`). */
function lazyAt(load: Load, path: readonly PropertyKey[]): unknown {
  return new Proxy(() => undefined, {
    get: (_target, key) => lazyAt(load, [...path, key]),
    apply: (_target, _this, args: unknown[]) =>
      load().then((client) => {
        const owner = path
          .slice(0, -1)
          .reduce<object>((o, k) => Reflect.get(o, k) as object, client);
        return Reflect.apply(Reflect.get(owner, path.at(-1) as PropertyKey), owner, args);
      }),
  });
}

/** Pairing paints first; the typed client and its wire schemas load when the first call starts. */
export function createLazyScanApi(deps: ScanApiDeps): ScanApi {
  let loading: Promise<ScanApi> | null = null;
  const instance = () =>
    (loading ??= import('./scan-api.ts').then((module) => module.createScanApi(deps)));
  // The first scan must not wait for a chunk: load it right after the first paint.
  setTimeout(() => void instance().catch(() => undefined), 0);
  return new Proxy({} as ScanApi, { get: (_target, key) => lazyAt(instance, [key]) });
}
