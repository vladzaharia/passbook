import { parseNativeUserAgent } from '@/shared/contracts/native-shell.ts';

/** True when the page runs inside the native staff app (its user agent carries the marker). */
export function isNativeApp(ua: string | undefined = globalThis.navigator?.userAgent): boolean {
  return parseNativeUserAgent(ua) !== null;
}
