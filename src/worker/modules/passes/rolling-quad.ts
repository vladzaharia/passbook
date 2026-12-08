import { encodeQuad } from '../../../shared/quad-code.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { toHex } from '../../platform/ids.ts';
import { liveQuadKeyVersions } from '../quad-codes/derive.ts';

/**
 * The rolling QuadCode: 4 characters that name the pass (the locator, fixed for a seed) and 4 that change each
 * step (the live part). Both come from sub-keys of the rolling master, like the other rolling keys; the seed and
 * handle never leave the server.
 */
const LOCATOR_LABEL = 'rolling-quad-loc.v1';
const LIVE_LABEL = 'rolling-quad.v1';
const LOC_REF_LABEL = 'quad-loc-ref-v1';
const TEXT = new TextEncoder();

export const QUAD_HALF = 4;

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data as BufferSource));
}

const subKey = (master: Uint8Array, label: string) => hmac(master, TEXT.encode(label));

/** The 4 characters that name a pass's seed: from its handle. */
export async function quadLocator(master: Uint8Array, handle: string): Promise<string> {
  const k = await subKey(master, LOCATOR_LABEL);
  return encodeQuad(await hmac(k, TEXT.encode(JSON.stringify([handle]))), QUAD_HALF);
}

/** The 4 characters of one step: from the seed. */
export async function liveQuad(master: Uint8Array, seed: string, step: number): Promise<string> {
  if (!Number.isSafeInteger(step) || step < 0)
    throw new RangeError('quad: step must be a non-negative integer');
  const k = await subKey(master, LIVE_LABEL);
  return encodeQuad(await hmac(k, TEXT.encode(JSON.stringify([seed, String(step)]))), QUAD_HALF);
}

/** The keyed reference of a locator, as `pass_rolling.quad_loc_ref` holds it. */
export async function quadLocRef(
  env: object,
  orgId: string,
  mode: string,
  locator: string,
  version: number,
): Promise<string> {
  const key = await derivedHmacKey(env, LOC_REF_LABEL, version);
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    TEXT.encode(JSON.stringify([orgId, mode, locator])) as BufferSource,
  );
  return toHex(new Uint8Array(mac).slice(0, 16));
}

/** The references of a typed locator under every live key version, for an IN lookup. */
export const quadLocRefs = (env: object, orgId: string, mode: string, locator: string) =>
  Promise.all(liveQuadKeyVersions(env).map((v) => quadLocRef(env, orgId, mode, locator, v)));
