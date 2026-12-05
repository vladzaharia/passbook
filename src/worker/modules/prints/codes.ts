import type { Mode } from '../../../shared/contracts/common.ts';
import { encodePrintCode, normalisePrintCode } from '../../../shared/print-code.ts';
import { derivedHmacKey, macKeyVersion } from '../../platform/crypto.ts';
import { toHex } from '../../platform/ids.ts';
import { parseKekVersion } from '../../platform/mac-key-config.ts';
import { macRootUnavailable, macRootVersions } from '../../platform/mac-roots.ts';

const encoder = new TextEncoder();
/**
 * Key root of a print's code (`pass_prints.code_key_version`). Print labels are not rotatable labels, so before
 * versioning every code was made under root 1; the migration stamps that on existing rows. A new print takes the
 * current MAC root (`MAC_KEY_VERSION`); a print keeps its own version until it is reprinted.
 */
export const currentPrintKeyVersion = (env: object): number => macKeyVersion(env);

/** `PRINT_CODE_MIN_VERSION`: the lowest key version whose codes still verify; unset means no floor. */
function printKeyFloor(env: object): number {
  const raw = (env as Record<string, unknown>).PRINT_CODE_MIN_VERSION;
  if (raw === undefined || raw === null || raw === '') return 1;
  const version = parseKekVersion(raw);
  if (version === null)
    throw macRootUnavailable('PRINT_CODE_MIN_VERSION must be a KEK version number');
  return version;
}

/**
 * The root versions codes verify under, ascending: those still in env and at or above the floor. A code under a
 * version not listed here no longer verifies (retired).
 */
export const livePrintKeyVersions = (env: object): number[] => {
  const floor = printKeyFloor(env);
  return macRootVersions(env).filter((v) => v >= floor);
};

export const printKeyVersionLive = (env: object, version: number): boolean =>
  livePrintKeyVersions(env).includes(version);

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

/**
 * The code printed on a ticket. Derived from the print id under the platform key, so nothing stores it
 * and the print page can show it again; only a holder of the key can compute it.
 */
export async function printCodeOf(
  env: object,
  print: { id: string; passId: string; orgId: string; mode: Mode; keyVersion?: number },
): Promise<string> {
  const bytes = await mac(
    env,
    'pass-print-code-v2',
    [print.orgId, print.mode, print.passId, print.id],
    print.keyVersion ?? currentPrintKeyVersion(env),
  );
  return encodePrintCode(bytes);
}

/** The canonical code a typed or scanned string names; null when it is not a valid print code. */
function printCodeKeyOf(clean: string): string | null {
  const parsed = normalisePrintCode(clean);
  return 'code' in parsed ? parsed.code : null;
}

/** The keyed reference the door looks a code up by (`print_code_hash`); null for a non-print string. */
export async function printCodeRef(
  env: object,
  orgId: string,
  mode: Mode,
  clean: string,
  version: number = currentPrintKeyVersion(env),
): Promise<string | null> {
  const code = printCodeKeyOf(clean);
  return code === null
    ? null
    : toHex(await mac(env, 'pass-print-ref-v2', [orgId, mode, code], version));
}

/** The door refs of a code under every live version, for an IN lookup; empty for a non-print string. */
export async function printCodeRefs(
  env: object,
  orgId: string,
  mode: Mode,
  clean: string,
): Promise<string[]> {
  if (printCodeKeyOf(clean) === null) return [];
  const refs = await Promise.all(
    livePrintKeyVersions(env).map((v) => printCodeRef(env, orgId, mode, clean, v)),
  );
  return refs.filter((r): r is string => r !== null);
}

/** The global reference a claim looks a print up by: an HMAC of the code alone, since the code names no org. */
export async function printCodeGlobalRef(
  env: object,
  clean: string,
  version: number = currentPrintKeyVersion(env),
): Promise<string | null> {
  const code = printCodeKeyOf(clean);
  return code === null ? null : toHex(await mac(env, 'pass-print-global-v2', [code], version));
}

/** The global refs of a code under every live version, for an IN lookup; empty for a non-print string. */
export async function printCodeGlobalRefs(env: object, clean: string): Promise<string[]> {
  if (printCodeKeyOf(clean) === null) return [];
  const refs = await Promise.all(
    livePrintKeyVersions(env).map((v) => printCodeGlobalRef(env, clean, v)),
  );
  return refs.filter((r): r is string => r !== null);
}

/** First 128 bits of SHA-256 of the code: the offline roster's hash of a scan code (`rosterHash`). */
export async function printRosterHash(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(code.trim()));
  return toHex(new Uint8Array(digest).slice(0, 16));
}
