import { type AppEnv, envString } from '../../platform/env.ts';
import type { Logger } from '../../platform/log.ts';
import { loopbackHttp } from '../wallet-providers/mock-endpoint.ts';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** Cloudflare's always-pass test secret answers with hostname example.com. */
const TEST_SECRET = '1x0000000000000000000000000000000AA';

/**
 * The e2e mock's verify URL. Honoured only with Cloudflare's test secret, and only when it and
 * `PUBLIC_BASE_URL` are both plain-http loopback: deploy:check forces https, so production never matches.
 */
function verifyUrl(env: object, secret: string): string {
  if (secret !== TEST_SECRET) return VERIFY_URL;
  const mock = loopbackHttp(envString(env, 'TURNSTILE_VERIFY_URL'));
  return mock && loopbackHttp(envString(env, 'PUBLIC_BASE_URL')) ? mock.href : VERIFY_URL;
}

/** Fail closed: any network, parse or protocol problem is a failed check, and is logged. */
export async function verifyTurnstile(
  env: Pick<AppEnv, 'TURNSTILE_SECRET' | 'PUBLIC_BASE_URL'>,
  token: string,
  ip: string | null,
  log: Logger,
  fetchImpl: typeof fetch = fetch,
  action: string,
): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) {
    log.error('auth.turnstile_unconfigured', { code: 'TURNSTILE_UNCONFIGURED' });
    return false;
  }
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
  if (ip && ip !== 'unknown') body.set('remoteip', ip);
  try {
    const res = await fetchImpl(verifyUrl(env, env.TURNSTILE_SECRET), {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      log.warn('auth.turnstile_unavailable', { code: 'TURNSTILE_UNAVAILABLE', status: res.status });
      return false;
    }
    const result = (await res.json()) as {
      success?: unknown;
      hostname?: unknown;
      action?: unknown;
    };
    if (result.success !== true) return false;
    // The test secret skips the hostname and action checks on a loopback origin only; elsewhere it fails them below.
    if (env.TURNSTILE_SECRET === TEST_SECRET && loopbackHttp(envString(env, 'PUBLIC_BASE_URL')))
      return true;
    // A token solved on another site that shares this widget must not pass here.
    const expected = new URL(env.PUBLIC_BASE_URL).hostname.toLowerCase();
    if (typeof result.hostname !== 'string' || result.hostname.toLowerCase() !== expected) {
      log.warn('auth.turnstile_hostname', { code: 'TURNSTILE_HOSTNAME' });
      return false;
    }
    // A token minted for another widget action (another form on the same site key) is refused.
    if (result.action !== action) {
      log.warn('auth.turnstile_action', { code: 'TURNSTILE_ACTION' });
      return false;
    }
    return true;
  } catch (error) {
    log.warn('auth.turnstile_unavailable', {
      code: 'TURNSTILE_UNAVAILABLE',
      error: error instanceof Error ? error.name : 'unknown',
    });
    return false;
  }
}
