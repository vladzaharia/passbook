import type { ScanApi } from './scan-api.ts';
import type { ScanApiDeps } from './scan-api-support.ts';

/** Pairing paints first; the typed client and its wire schemas load when the first call starts. */
export function createLazyScanApi(deps: ScanApiDeps): ScanApi {
  let loading: Promise<ScanApi> | null = null;
  const instance = () =>
    (loading ??= import('./scan-api.ts').then((module) => module.createScanApi(deps)));
  // The first scan must not wait for a chunk: load it right after the first paint.
  setTimeout(() => void instance().catch(() => undefined), 0);
  return new Proxy({} as ScanApi, {
    get:
      (_target, key) =>
      (...args: unknown[]) =>
        instance().then((client) => Reflect.apply(Reflect.get(client, key), client, args)),
  });
}
