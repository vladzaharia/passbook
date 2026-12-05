import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { fromBase64Url, toBase32 } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { atRest, scanCodeDigest } from './scan-code-at-rest.ts';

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

/**
 * The scan code of a pass: the opened seal, or, while the column switch is off and the pass has no seal,
 * the column itself. Null when neither holds one. The only decrypt.
 */
export async function revealScanCode(
  env: object,
  pass: { id: string; orgId: string; scanCode: string | null },
  seal: ScanCodeSeal | null,
): Promise<string | null> {
  if (seal)
    return decryptSecretText(
      await loadKekRing(env),
      seal.envelope,
      credentialAad(pass.id, pass.orgId, KIND),
    );
  return atRest.column ? null : pass.scanCode;
}
