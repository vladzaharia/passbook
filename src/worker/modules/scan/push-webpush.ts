import { isPushServiceUrl } from '../../../shared/contracts/scan-push.ts';
import { fromBase64Url, randomBytes, toBase64Url } from '../../platform/ids.ts';
import type { SafeFetch } from '../../platform/safe-fetch.ts';

const enc = new TextEncoder();
const buf = (b: Uint8Array) => b as BufferSource;
const RECORD_SIZE = 4096;

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

export interface PushKeys {
  p256dh: string;
  auth: string;
}

/** Test seam: a fixed salt and application server key pair (RFC 8291 section 5). */
export interface EncryptFixture {
  salt: Uint8Array;
  asPrivate: CryptoKey;
  asPublic: Uint8Array;
}

/** RFC 8291 aes128gcm: one record, header = salt, record size, key id (the server public key). */
export async function encryptPayload(
  plaintext: Uint8Array,
  keys: PushKeys,
  fixture?: EncryptFixture,
): Promise<Uint8Array> {
  const uaPublic = fromBase64Url(keys.p256dh);
  const authSecret = fromBase64Url(keys.auth);
  let asPrivate: CryptoKey;
  let asPublic: Uint8Array;
  if (fixture) ({ asPrivate, asPublic } = fixture);
  else {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair;
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(
      (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer,
    );
  }
  const salt = fixture?.salt ?? randomBytes(16);
  const uaKey = await crypto.subtle.importKey(
    'raw',
    buf(uaPublic),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdh = new Uint8Array(
    await crypto.subtle.deriveBits(
      // The Workers typings name this field `$public`; the runtime and the Web Crypto spec say `public`.
      { name: 'ECDH', public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asPrivate,
      256,
    ),
  );
  const ikm = await hkdf(
    authSecret,
    ecdh,
    concat(enc.encode('WebPush: info\0'), uaPublic, asPublic),
    32,
  );
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  const record = concat(plaintext, new Uint8Array([2]));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, key, buf(record)),
  );
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/** RFC 8292: an ES256 JWT for the push service's origin, valid for 12 hours at most. */
export async function vapidJwt(
  endpoint: string,
  subject: string,
  publicKey: string,
  privateKey: string,
  nowSec: number,
): Promise<string> {
  const point = fromBase64Url(publicKey);
  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: toBase64Url(point.slice(1, 33)),
      y: toBase64Url(point.slice(33, 65)),
      d: privateKey,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const part = (o: object) => toBase64Url(enc.encode(JSON.stringify(o)));
  const input = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: nowSec + 12 * 3600,
    sub: subject,
  })}`;
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    buf(enc.encode(input)),
  );
  return `${input}.${toBase64Url(new Uint8Array(sig))}`;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Posts one encrypted message. Returns the push service's status; a refused host, redirect or failure is 0. */
export async function sendWebPush(
  send: SafeFetch,
  vapid: VapidConfig,
  sub: { endpoint: string; keys: PushKeys },
  payload: object,
  nowSec: number,
): Promise<number> {
  if (!isPushServiceUrl(sub.endpoint)) return 0;
  const body = await encryptPayload(enc.encode(JSON.stringify(payload)), sub.keys);
  const jwt = await vapidJwt(
    sub.endpoint,
    vapid.subject,
    vapid.publicKey,
    vapid.privateKey,
    nowSec,
  );
  try {
    const res = await send(sub.endpoint, {
      method: 'POST',
      headers: {
        authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: '90',
        urgency: 'high',
        topic: 'help',
      },
      body: body,
    });
    return res.status;
  } catch {
    return 0;
  }
}
