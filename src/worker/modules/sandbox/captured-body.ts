import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';

/**
 * A captured test-mode message holds working `/p/<token>` and `/b/<token>` links, so its body is stored
 * sealed (AAD capture id|org) and opened where the test inbox reads or forwards it: the links still work.
 * A stored body without the prefix is refused.
 */
const PREFIX = 'enc1:';

export class CaptureBodyUnsealedError extends AppError {
  constructor() {
    super('CAPTURE_BODY_UNSEALED', 500, 'A captured message body could not be opened.');
  }
}
const aad = (id: string, orgId: string) => credentialAad(id, orgId, 'captured-email');

export async function sealBody(
  env: object,
  id: string,
  orgId: string,
  body: string,
): Promise<string> {
  const e = await encryptSecret(await loadKekRing(env), body, aad(id, orgId));
  const parts = [e.kekVersion, e.iv, e.wrappedDek, e.ciphertext].map((p) =>
    typeof p === 'number' ? String(p) : toBase64(p),
  );
  return PREFIX + parts.join('.');
}

export async function openBody(
  env: object,
  id: string,
  orgId: string,
  stored: string,
): Promise<string> {
  if (!stored.startsWith(PREFIX)) throw new CaptureBodyUnsealedError();
  const [kek = '', iv = '', wrapped = '', cipher = ''] = stored.slice(PREFIX.length).split('.');
  const e: Envelope = {
    kekVersion: Number(kek),
    iv: fromBase64(iv),
    wrappedDek: fromBase64(wrapped),
    ciphertext: fromBase64(cipher),
  };
  return decryptSecretText(await loadKekRing(env), e, aad(id, orgId));
}
