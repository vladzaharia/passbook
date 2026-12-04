import { derivedHmacKey } from '../../platform/crypto.ts';
import { ValidationError } from '../../platform/errors.ts';
import { fromBase64Url, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const NONCE = 12;
const TAG = 16;
const enc = new TextEncoder();

const mac = async (key: CryptoKey, data: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.sign('HMAC', key, data as BufferSource));

/** A keystream of HMAC blocks over the nonce, so the sealed text hides what the cursor holds. */
async function stream(key: CryptoKey, nonce: Uint8Array, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(Math.ceil(length / 32) * 32);
  for (let i = 0; i * 32 < length; i++)
    out.set(await mac(key, new Uint8Array([...nonce, i])), i * 32);
  return out.subarray(0, length);
}

/** The kiosk's roster cursor, sealed: the device holds no pass id and cannot make one up. */
export async function sealCursor(ctx: ServiceContext, plain: string): Promise<string> {
  const key = await derivedHmacKey(ctx.env, 'kiosk-roster-cursor.v1');
  const nonce = fromBase64Url(ctx.ids.token(NONCE)).subarray(0, NONCE);
  const body = enc.encode(plain);
  const pad = await stream(key, nonce, body.length);
  const ct = body.map((b, i) => b ^ (pad[i] ?? 0));
  const tag = (await mac(key, new Uint8Array([...nonce, ...ct]))).subarray(0, TAG);
  return toBase64Url(new Uint8Array([...nonce, ...ct, ...tag]));
}

export async function openCursor(ctx: ServiceContext, sealed: string): Promise<string> {
  const bad = () => new ValidationError('Bad cursor.');
  let raw: Uint8Array;
  try {
    raw = fromBase64Url(sealed);
  } catch {
    throw bad();
  }
  if (raw.length <= NONCE + TAG) throw bad();
  const key = await derivedHmacKey(ctx.env, 'kiosk-roster-cursor.v1');
  const nonce = raw.subarray(0, NONCE);
  const ct = raw.subarray(NONCE, raw.length - TAG);
  const tag = raw.subarray(raw.length - TAG);
  const want = (await mac(key, new Uint8Array([...nonce, ...ct]))).subarray(0, TAG);
  let diff = 0;
  for (let i = 0; i < TAG; i++) diff |= (want[i] ?? 0) ^ (tag[i] ?? 0);
  if (diff !== 0) throw bad();
  const pad = await stream(key, nonce, ct.length);
  return new TextDecoder().decode(ct.map((b, i) => b ^ (pad[i] ?? 0)));
}
