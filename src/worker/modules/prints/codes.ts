import type { Mode } from '../../../shared/contracts/common.ts';
import { encodePrintCode, normalisePrintCode } from '../../../shared/print-code.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { toHex } from '../../platform/ids.ts';

const encoder = new TextEncoder();
const mac = async (env: object, label: string, parts: string[]): Promise<Uint8Array> => {
  const key = await derivedHmacKey(env, label);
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
  print: { id: string; passId: string; orgId: string; mode: Mode },
): Promise<string> {
  const bytes = await mac(env, 'pass-print-code-v2', [
    print.orgId,
    print.mode,
    print.passId,
    print.id,
  ]);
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
): Promise<string | null> {
  const code = printCodeKeyOf(clean);
  return code === null ? null : toHex(await mac(env, 'pass-print-ref-v2', [orgId, mode, code]));
}

/** The global reference a claim looks a print up by: an HMAC of the code alone, since the code names no org. */
export async function printCodeGlobalRef(env: object, clean: string): Promise<string | null> {
  const code = printCodeKeyOf(clean);
  return code === null ? null : toHex(await mac(env, 'pass-print-global-v2', [code]));
}

/** First 128 bits of SHA-256 of the code: the offline roster's hash of a scan code (`rosterHash`). */
export async function printRosterHash(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(code.trim()));
  return toHex(new Uint8Array(digest).slice(0, 16));
}
