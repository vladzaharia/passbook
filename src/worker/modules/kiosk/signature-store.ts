import { credentialAad, decryptSecret, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** The R2 key of one acceptance's signature. */
export const signatureKey = (orgId: string, acceptanceId: string): string =>
  `orgs/${orgId}/agreements/${acceptanceId}.sig`;

const aadOf = (acceptanceId: string, orgId: string): string =>
  credentialAad(acceptanceId, orgId, 'agreement-signature');

const IV = 12;

/** Frame: kek version (u32), wrapped DEK length (u16), wrapped DEK, iv, ciphertext. */
function frame(e: {
  kekVersion: number;
  wrappedDek: Uint8Array;
  iv: Uint8Array;
  ciphertext: Uint8Array;
}) {
  const out = new Uint8Array(6 + e.wrappedDek.length + IV + e.ciphertext.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, e.kekVersion);
  view.setUint16(4, e.wrappedDek.length);
  out.set(e.wrappedDek, 6);
  out.set(e.iv, 6 + e.wrappedDek.length);
  out.set(e.ciphertext, 6 + e.wrappedDek.length + IV);
  return out;
}

function unframe(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wrapped = view.getUint16(4);
  const at = 6 + wrapped;
  return {
    kekVersion: view.getUint32(0),
    wrappedDek: bytes.subarray(6, at),
    iv: bytes.subarray(at, at + IV),
    ciphertext: bytes.subarray(at + IV),
  };
}

/** Encrypts the PNG under its acceptance's AAD and stores it; returns the key. A failed put throws. */
export async function putSignature(
  ctx: ServiceContext,
  orgId: string,
  acceptanceId: string,
  png: Uint8Array,
): Promise<string> {
  const envelope = await encryptSecret(await loadKekRing(ctx.env), png, aadOf(acceptanceId, orgId));
  const key = signatureKey(orgId, acceptanceId);
  await ctx.env.BUCKET.put(key, frame(envelope));
  return key;
}

/** The decrypted PNG, or null when the object is gone. Decrypts only under the acceptance's own AAD. */
export async function getSignature(
  ctx: ServiceContext,
  orgId: string,
  acceptanceId: string,
  key: string,
): Promise<Uint8Array | null> {
  const object = await ctx.env.BUCKET.get(key);
  if (!object) return null;
  return decryptSecret(
    await loadKekRing(ctx.env),
    unframe(new Uint8Array(await object.arrayBuffer())),
    aadOf(acceptanceId, orgId),
  );
}

/** Removes the objects in one call; a missing one counts as deleted. A failure throws, so nothing is marked. */
export async function deleteSignatures(ctx: ServiceContext, keys: string[]): Promise<void> {
  if (keys.length > 0) await ctx.env.BUCKET.delete(keys);
}
