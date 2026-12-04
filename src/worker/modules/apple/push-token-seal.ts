import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  keyedDigest,
  loadKekRing,
} from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';

const MAC_LABEL = 'apple-push-token.v1';
const KIND = 'apple-push-token';

/** A sealed holder push token: `mac` goes in `push_token`, the envelope in the four envelope columns. */
export interface SealedPushToken {
  /** Keyed digest stored in `push_token`: equal tokens match, the token itself is not recoverable. */
  mac: string;
  envelope: Envelope;
}

/** The columns of a row that may hold a sealed token (devices, registrations): all NULL for a legacy row. */
export interface EnvelopeRow {
  kek_version: number | null;
  iv: ArrayBuffer | null;
  wrapped_dek: ArrayBuffer | null;
  ciphertext: ArrayBuffer | null;
}

export class PushTokenUnsealableError extends AppError {
  constructor(cause?: unknown) {
    super('PUSH_TOKEN_UNSEALABLE', 500, 'A stored push token could not be opened.', { cause });
  }
}

/** The AAD of a device row (`passId` empty) or of a registration row. Also the keys.rewrap AAD builder. */
export const pushTokenAad = (deviceId: string, identityId: string, passId: string) =>
  credentialAad(deviceId, identityId, `${KIND}:${passId}`);

export const pushTokenMac = (env: object, token: string): Promise<string> =>
  keyedDigest(env, MAC_LABEL, token);

export async function sealPushToken(
  env: object,
  deviceId: string,
  identityId: string,
  passId: string,
  token: string,
): Promise<SealedPushToken> {
  const envelope = await encryptSecret(
    await loadKekRing(env),
    token,
    pushTokenAad(deviceId, identityId, passId),
  );
  return { mac: await pushTokenMac(env, token), envelope };
}

/** The token sealed for a registration and, under its own AAD, for the shared device row. */
export async function sealRegistrationTokens(
  env: object,
  deviceId: string,
  identityId: string,
  passId: string,
  token: string,
): Promise<{ device: SealedPushToken; registration: SealedPushToken }> {
  return {
    device: await sealPushToken(env, deviceId, identityId, '', token),
    registration: await sealPushToken(env, deviceId, identityId, passId, token),
  };
}

/** `push_token, kek_version, iv, wrapped_dek, ciphertext` in the order the writers bind them. */
export const sealedColumns = (s: SealedPushToken) => [
  s.mac,
  s.envelope.kekVersion,
  s.envelope.iv,
  s.envelope.wrappedDek,
  s.envelope.ciphertext,
];

/** The envelope of a row, or null for a legacy row that holds a plain token. A part-written one is never a plain token: it comes back with empty parts, so opening it fails as unsealable on that row alone. */
export function envelopeOf(row: EnvelopeRow): Envelope | null {
  if (row.kek_version === null) return null;
  return {
    kekVersion: row.kek_version,
    iv: new Uint8Array(row.iv ?? new ArrayBuffer(0)),
    wrappedDek: new Uint8Array(row.wrapped_dek ?? new ArrayBuffer(0)),
    ciphertext: new Uint8Array(row.ciphertext ?? new ArrayBuffer(0)),
  };
}

/** The token to hand to APNs: opens the sealed copy, or returns a legacy plain value as it is. */
export async function openPushToken(
  env: object,
  deviceId: string,
  identityId: string,
  passId: string,
  stored: string,
  envelope: Envelope | null,
): Promise<string> {
  if (!envelope) return stored;
  try {
    return await decryptSecretText(
      await loadKekRing(env),
      envelope,
      pushTokenAad(deviceId, identityId, passId),
    );
  } catch (cause) {
    throw new PushTokenUnsealableError(cause);
  }
}
