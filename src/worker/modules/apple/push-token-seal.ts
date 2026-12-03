import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  keyedDigest,
  loadKekRing,
} from '../../platform/crypto.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';

const MAC_LABEL = 'apple-push-token.v1';
const KIND = 'apple-push-token';

export interface SealedPushToken {
  /** Keyed digest stored in `push_token`: equal tokens match, the token itself is not recoverable. */
  mac: string;
  sealed: string;
}

const aadOf = (deviceId: string, identityId: string) => credentialAad(deviceId, identityId, KIND);

export async function sealPushToken(
  env: object,
  deviceId: string,
  identityId: string,
  token: string,
): Promise<SealedPushToken> {
  const e = await encryptSecret(await loadKekRing(env), token, aadOf(deviceId, identityId));
  const sealed = JSON.stringify({
    k: e.kekVersion,
    i: toBase64(e.iv),
    w: toBase64(e.wrappedDek),
    c: toBase64(e.ciphertext),
  });
  return { mac: await keyedDigest(env, MAC_LABEL, token), sealed };
}

/** The token to hand to APNs: opens the sealed copy, or returns a legacy plain value as it is. */
export async function openPushToken(
  env: object,
  deviceId: string,
  identityId: string,
  stored: string,
  sealed: string | null,
): Promise<string> {
  if (!sealed) return stored;
  const p = JSON.parse(sealed) as { k: number; i: string; w: string; c: string };
  const envelope: Envelope = {
    kekVersion: p.k,
    iv: fromBase64(p.i),
    wrappedDek: fromBase64(p.w),
    ciphertext: fromBase64(p.c),
  };
  return decryptSecretText(await loadKekRing(env), envelope, aadOf(deviceId, identityId));
}
