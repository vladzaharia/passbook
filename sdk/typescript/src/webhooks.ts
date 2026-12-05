import { WebhookSignatureError } from './errors.ts';
import type { WebhookEvent } from './generated/schemas.ts';

type HeaderBag = Headers | Record<string, string | ReadonlyArray<string> | undefined>;

export interface VerifyOptions {
  /** How far the signed timestamp may be from now, either way. Default 300. */
  toleranceSeconds?: number;
  /** Unix seconds; for tests. */
  now?: number;
}

const encoder = new TextEncoder();

function header(headers: HeaderBag, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name)
      return Array.isArray(value) ? value.join(', ') : (value as string | undefined);
  }
  return undefined;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Checks a webhook delivery and returns the event. Pass the raw body exactly as received, before any
 * JSON parsing. The signature is HMAC-SHA256 over `<timestamp>.<body>`; while a secret rotates the
 * header lists one `v1=` value per live secret and any match passes.
 * Throws `WebhookSignatureError` on a missing, malformed, stale or wrong signature.
 */
export async function verifyWebhook(
  payload: string | ArrayBuffer | Uint8Array,
  headers: HeaderBag,
  secret: string | ReadonlyArray<string>,
  options: VerifyOptions = {},
): Promise<WebhookEvent> {
  const body = await verifiedBody(payload, headers, secret, options);
  return JSON.parse(new TextDecoder().decode(body)) as WebhookEvent;
}

async function verifiedBody(
  payload: string | ArrayBuffer | Uint8Array,
  headers: HeaderBag,
  secret: string | ReadonlyArray<string>,
  options: VerifyOptions,
): Promise<Uint8Array> {
  const secrets = (Array.isArray(secret) ? secret : [secret]).filter(
    (s): s is string => typeof s === 'string' && s !== '',
  );
  if (secrets.length === 0)
    throw new WebhookSignatureError('no_secret', 'A non-empty webhook secret is required.');
  const signature = header(headers, 'x-passbook-signature');
  const timestamp = header(headers, 'x-passbook-timestamp');
  if (!signature || !timestamp)
    throw new WebhookSignatureError(
      'missing_header',
      'The x-passbook-signature and x-passbook-timestamp headers are required.',
    );
  const candidates = signature
    .split(',')
    .map((part) => /^v1=([0-9a-f]{64})$/.exec(part.trim())?.[1])
    .filter((hex): hex is string => hex !== undefined);
  if (!/^\d{9,12}$/.test(timestamp) || candidates.length === 0)
    throw new WebhookSignatureError('malformed', 'The signature or timestamp header is malformed.');

  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > (options.toleranceSeconds ?? 300))
    throw new WebhookSignatureError(
      'timestamp_out_of_range',
      'The timestamp is outside the tolerance.',
    );

  const body = typeof payload === 'string' ? encoder.encode(payload) : new Uint8Array(payload);
  const head = encoder.encode(`${timestamp}.`);
  const message = new Uint8Array(head.length + body.length);
  message.set(head);
  message.set(body, head.length);

  let matched = false;
  for (const s of secrets) {
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(s),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    for (const hex of candidates) {
      if (await crypto.subtle.verify('HMAC', key, fromHex(hex), message)) matched = true;
    }
  }
  if (!matched) throw new WebhookSignatureError('mismatch', 'The signature does not match.');
  return body;
}

/** The header a receiver answers a `webhook.verify` challenge in. */
export const CHALLENGE_HEADER = 'x-passbook-challenge-response';

/**
 * Answers the `webhook.verify` challenge PassBook sends to a new or changed endpoint, and again every 90
 * days. Until the receiver answers, PassBook delivers no events to it. Checks the delivery's signature
 * first, then returns the value for the `x-passbook-challenge-response` header: `v1=` and the HMAC-SHA256
 * of `challenge.<challenge>` under the secret. Answer `200` with that header.
 * Throws `WebhookSignatureError` on a bad signature or a body that is not a challenge.
 */
export async function verifyChallenge(
  payload: string | ArrayBuffer | Uint8Array,
  headers: HeaderBag,
  secret: string,
  options: VerifyOptions = {},
): Promise<string> {
  const body = await verifiedBody(payload, headers, secret, options);
  const parsed = JSON.parse(new TextDecoder().decode(body)) as {
    type?: unknown;
    challenge?: unknown;
  };
  if (parsed.type !== 'webhook.verify' || typeof parsed.challenge !== 'string' || !parsed.challenge)
    throw new WebhookSignatureError('malformed', 'The body is not a webhook.verify challenge.');
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`challenge.${parsed.challenge}`)),
  );
  return `v1=${Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
