import { derivedHmacKey } from '../../platform/crypto.ts';
import { ValidationError } from '../../platform/errors.ts';
import { fromBase64Url, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const NONCE = 12;
const TAG = 16;
const enc = new TextEncoder();

/** An AES-GCM key from the platform's derived MAC key: its HMAC of a fixed label is the key bytes. */
async function cursorKey(ctx: ServiceContext): Promise<CryptoKey> {
  const mac = await derivedHmacKey(ctx.env, 'kiosk-roster-cursor.v1');
  const bytes = await crypto.subtle.sign('HMAC', mac, enc.encode('aes-gcm-key'));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** The kiosk's roster cursor, sealed and bound to `aad` (the kiosk): no pass id, and not reusable elsewhere. */
export async function sealCursor(ctx: ServiceContext, plain: string, aad: string): Promise<string> {
  const iv = fromBase64Url(ctx.ids.token(NONCE)).subarray(0, NONCE);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode(aad) as BufferSource },
      await cursorKey(ctx),
      enc.encode(plain),
    ),
  );
  return toBase64Url(new Uint8Array([...iv, ...ct]));
}

export async function openCursor(
  ctx: ServiceContext,
  sealed: string,
  aad: string,
): Promise<string> {
  const bad = () => new ValidationError('Bad cursor.');
  let raw: Uint8Array;
  try {
    raw = fromBase64Url(sealed);
  } catch {
    throw bad();
  }
  if (raw.length <= NONCE + TAG) throw bad();
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: raw.subarray(0, NONCE) as BufferSource,
        additionalData: enc.encode(aad) as BufferSource,
      },
      await cursorKey(ctx),
      raw.subarray(NONCE) as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw bad();
  }
}
