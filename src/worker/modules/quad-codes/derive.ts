import type { Mode } from '../../../shared/contracts/common.ts';
import { encodeQuad } from '../../../shared/quad-code.ts';
import { derivedHmacKey, macKeyVersion } from '../../platform/crypto.ts';
import { toHex } from '../../platform/ids.ts';
import { parseKekVersion } from '../../platform/mac-key-config.ts';
import { macRootUnavailable, macRootVersions } from '../../platform/mac-roots.ts';

/** Where a QuadCode comes from: its full key is the pass's scan code, a print's code or a guest code. */
export type QuadSource = 'pass' | 'print' | 'guest';

/** Salts 0-7 only separate two codes that collide; a rotation moves `gen`. */
export const QUAD_SALTS = 8;

const CODE_LABEL = 'quad-code-v1';
const REF_LABEL = 'quad-ref-v1';
const encoder = new TextEncoder();

/** The key root a new QuadCode row takes (`MAC_KEY_VERSION`). */
export const currentQuadKeyVersion = (env: object): number => macKeyVersion(env);

/** `QUAD_CODE_MIN_VERSION`: the lowest key version whose codes still verify; unset means no floor. */
function quadKeyFloor(env: object): number {
  const raw = (env as Record<string, unknown>).QUAD_CODE_MIN_VERSION;
  if (raw === undefined || raw === null || raw === '') return 1;
  const version = parseKekVersion(raw);
  if (version === null)
    throw macRootUnavailable('QUAD_CODE_MIN_VERSION must be a KEK version number');
  return version;
}

/** The root versions a QuadCode verifies under, ascending. */
export const liveQuadKeyVersions = (env: object): number[] => {
  const floor = quadKeyFloor(env);
  return macRootVersions(env).filter((v) => v >= floor);
};

const mac = async (
  env: object,
  label: string,
  parts: string[],
  version: number,
): Promise<Uint8Array> => {
  const key = await derivedHmacKey(env, label, version);
  return new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify(parts)) as BufferSource),
  );
};

export interface QuadKey {
  source: QuadSource;
  orgId: string;
  mode: Mode;
  /** The full key: the scan code, the 32-character print code or the guest code. */
  fullKey: string;
  gen: number;
  salt: number;
  keyVersion?: number;
}

/** The 8 characters (no space) for a key at a generation and salt. Never store or log the result. */
export async function quadOf(env: object, key: QuadKey): Promise<string> {
  const bytes = await mac(
    env,
    CODE_LABEL,
    [key.source, key.orgId, key.mode, key.fullKey, String(key.gen), String(key.salt)],
    key.keyVersion ?? currentQuadKeyVersion(env),
  );
  return encodeQuad(bytes);
}

/** The 128-bit keyed reference (32 hex) of a code: what `pass_quad_codes.quad_ref` holds. */
export async function quadRefOf(
  env: object,
  orgId: string,
  mode: Mode,
  quad: string,
  version: number = currentQuadKeyVersion(env),
): Promise<string> {
  return toHex((await mac(env, REF_LABEL, [orgId, mode, quad], version)).slice(0, 16));
}

/** The references of a code under every live version, for an IN lookup. */
export async function quadRefsOf(
  env: object,
  orgId: string,
  mode: Mode,
  quad: string,
): Promise<string[]> {
  return Promise.all(liveQuadKeyVersions(env).map((v) => quadRefOf(env, orgId, mode, quad, v)));
}
