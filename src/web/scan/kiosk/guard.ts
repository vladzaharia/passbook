import { ScanApiError } from '../api/scan-api.ts';
import type { KioskApi } from './api.ts';

/** A 401 that says this device is no longer a paired scanner: unpaired, removed or signed out. */
export const deviceGone = (error: unknown): boolean =>
  error instanceof ScanApiError &&
  error.status === 401 &&
  (error.code === 'SCANNER_REVOKED' || error.code === 'SCANNER_UNAUTHENTICATED');

/** Wraps every call: a device-gone answer from any of them tells the owner once, then rethrows. */
export function guardKioskApi(api: KioskApi, onGone: () => void): KioskApi {
  let told = false;
  const wrapped = Object.fromEntries(
    Object.entries(api).map(([name, fn]) => [
      name,
      async (...args: unknown[]) => {
        try {
          const result = await (fn as (...a: unknown[]) => unknown)(...args);
          told = false;
          return result;
        } catch (error) {
          if (deviceGone(error) && !told) {
            told = true;
            onGone();
          }
          throw error;
        }
      },
    ]),
  );
  return wrapped as unknown as KioskApi;
}
