import { safeEqual, toHex } from '../../platform/ids.ts';
import type { SafeFetch, SafeResponse } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { EndpointRow } from './repo-endpoints.ts';
import { requestHeaders } from './sign.ts';

export const VERIFY_EVERY_MS = 90 * 86_400_000;
/** After a failed challenge at delivery time the next one waits this long. */
export const VERIFY_BACKOFF_MS = 3_600_000;
export const CHALLENGE_HEADER = 'x-passbook-challenge-response';

export type VerifyReason = 'UNREACHABLE' | 'BAD_STATUS' | 'BAD_RESPONSE' | 'URL_CHANGED';
export type VerifyResult = { ok: true } | { ok: false; reason: VerifyReason };

const encoder = new TextEncoder();

/** The answer a receiver computes: `v1=` and the hex HMAC-SHA256 of `challenge.<challenge>` under the secret. */
export async function challengeAnswer(secret: string, challenge: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return `v1=${toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`challenge.${challenge}`))))}`;
}

/**
 * Only an endpoint a person pointed at a URL is challenged: a capture endpoint sends nothing, and a Zapier
 * endpoint is made by PassBook's own connection, which holds both ends.
 */
export function needsVerify(endpoint: EndpointRow, now: number): boolean {
  if (endpoint.target !== 'url' || endpoint.ownerConnectionId !== null) return false;
  return endpoint.verifiedAt === null || now - endpoint.verifiedAt > VERIFY_EVERY_MS;
}

/**
 * Posts a signed `webhook.verify` with a random challenge. A receiver that holds a live secret (current or
 * rotating) answers 2xx with the HMAC of the challenge; a new owner of the domain can answer 2xx but has no
 * secret. Redirects are not followed.
 */
export async function challengeEndpoint(
  ctx: ServiceContext,
  send: SafeFetch,
  endpoint: EndpointRow,
  secrets: readonly string[],
): Promise<VerifyResult> {
  const challenge = ctx.ids.token();
  const nowMs = ctx.clock.now();
  const body = JSON.stringify({ type: 'webhook.verify', challenge });
  let res: SafeResponse;
  try {
    res = await send(endpoint.url, {
      method: 'POST',
      headers: await requestHeaders({
        eventId: ctx.ids.id(),
        eventType: 'webhook.verify',
        secrets,
        nowMs,
        body,
      }),
      body,
    });
  } catch {
    return { ok: false, reason: 'UNREACHABLE' };
  }
  if (res.status < 200 || res.status >= 300) return { ok: false, reason: 'BAD_STATUS' };
  const answer = res.headers.get(CHALLENGE_HEADER)?.trim() ?? '';
  let match = false;
  for (const secret of secrets) {
    if (await safeEqual(answer, await challengeAnswer(secret, challenge))) match = true;
  }
  return match ? { ok: true } : { ok: false, reason: 'BAD_RESPONSE' };
}
