import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  keyedDigest,
  loadKekRing,
} from '../../platform/crypto.ts';
import {
  type EnvelopeRow,
  envelopeOf,
  PushTokenUnsealableError,
  type SealedPushToken,
} from '../apple/push-token-seal.ts';

const MAC_LABEL = 'device-pass-push-token.v1';
const KIND = 'device-pass-push-token';

export { type EnvelopeRow, envelopeOf, type SealedPushToken };

/** The AAD of a device pass phone's token: the device is the id, the device pass the scope. Also the keys.rewrap AAD builder. */
export const devicePassPushAad = (devicePassId: string, deviceId: string) =>
  credentialAad(deviceId, devicePassId, KIND);

export const devicePassPushMac = (env: object, token: string): Promise<string> =>
  keyedDigest(env, MAC_LABEL, token);

/** `mac` goes in `push_token`, the envelope in the four envelope columns. */
export async function sealDevicePassPush(
  env: object,
  devicePassId: string,
  deviceId: string,
  token: string,
): Promise<SealedPushToken> {
  const envelope = await encryptSecret(
    await loadKekRing(env),
    token,
    devicePassPushAad(devicePassId, deviceId),
  );
  return { mac: await devicePassPushMac(env, token), envelope };
}

/** The token to hand to APNs: opens the sealed copy, or returns a legacy plain value as it is. */
export async function openDevicePassPush(
  env: object,
  devicePassId: string,
  deviceId: string,
  stored: string,
  envelope: Envelope | null,
): Promise<string> {
  if (!envelope) return stored;
  try {
    return await decryptSecretText(
      await loadKekRing(env),
      envelope,
      devicePassPushAad(devicePassId, deviceId),
    );
  } catch (cause) {
    throw new PushTokenUnsealableError(cause);
  }
}
