import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { UnavailableError } from '../../platform/errors.ts';
import { fromBase64Url, sha256Hex, toBase32 } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeDigest } from './scan-code-at-rest.ts';

/** The sealed copy of a scan code: the envelope that goes in `pass_scan_code_seals`. */
export interface ScanCodeSeal {
  envelope: Envelope;
}

const KIND = 'scan-code';

/** Seals a canonical scan code to its pass and org. */
export async function sealScanCode(
  env: object,
  code: string,
  passId: string,
  orgId: string,
): Promise<ScanCodeSeal> {
  return {
    envelope: await encryptSecret(await loadKekRing(env), code, credentialAad(passId, orgId, KIND)),
  };
}

/** 128 random bits as 26 base32 characters (A-Z, 2-7): QR-alphanumeric friendly. Callers outside the seam use `mintScanCode`. */
export function freshScanCode(ctx: Pick<ServiceContext, 'ids'>): string {
  return toBase32(fromBase64Url(ctx.ids.token(16)));
}

/** A code that belongs to no pass and has no seal: a code to present that nothing resolves. */
export function absentScanCode(ctx: Pick<ServiceContext, 'ids'>): string {
  return freshScanCode(ctx);
}

/** A new scan code with its column digest and seal. The mint. */
export async function mintScanCode(
  ctx: Pick<ServiceContext, 'env' | 'ids'>,
  owner: { passId: string; orgId: string },
): Promise<{ code: string; digest: string; seal: ScanCodeSeal }> {
  const code = freshScanCode(ctx);
  return {
    code,
    digest: await scanCodeDigest(code),
    seal: await sealScanCode(ctx.env, code, owner.passId, owner.orgId),
  };
}

const DIGEST_SHAPE = /^[0-9a-f]{64}$/;
export const sealMissing = () =>
  new UnavailableError(
    'The pass code is not available. Try again later.',
    'SCAN_CODE_SEAL_MISSING',
  );

/**
 * The scan code of a pass, by the shape of its column: a 64-hex digest needs a seal that opens to a code
 * with that digest; a code in the column is the code, and a seal beside it must open to the same code.
 * Null when the column is empty. Any mismatch or decrypt failure is `SCAN_CODE_SEAL_MISSING`. The only decrypt.
 */
export async function revealScanCode(
  env: object,
  pass: { id: string; orgId: string; scanCodeDigest: string | null },
  seal: ScanCodeSeal | null,
): Promise<string | null> {
  const column = pass.scanCodeDigest;
  if (column === null) return null;
  const digested = DIGEST_SHAPE.test(column);
  if (!seal) {
    if (digested) throw sealMissing();
    return column;
  }
  let code: string;
  try {
    code = await decryptSecretText(
      await loadKekRing(env),
      seal.envelope,
      credentialAad(pass.id, pass.orgId, KIND),
    );
  } catch {
    throw sealMissing();
  }
  if ((digested ? await sha256Hex(code) : code) !== column) throw sealMissing();
  return code;
}
