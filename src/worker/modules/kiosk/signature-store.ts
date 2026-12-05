import { credentialAad, decryptSecret, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { claimSignatureRow, signatureRowState } from './repo-signature-held.ts';

/**
 * The R2 key of one signature object, always built here, never read from a row. Every write (the first put, each
 * reseal) mints its own `object` name and the row's `signature_object` names the live one, so a writer only ever
 * deletes the object it wrote itself or the one it replaced.
 */
export const signatureKey = (orgId: string, acceptanceId: string, object: string): string =>
  `orgs/${orgId}/agreements/${acceptanceId}.${object}.sig`;

/** The acceptance id and object name an object key under the prefix names, or null for anything else. */
export function parseSignatureKey(
  orgId: string,
  key: string,
): { acceptanceId: string; object: string } | null {
  const m = /^(.+)\.([A-Za-z0-9_-]+)\.sig$/.exec(key.slice(signaturePrefix(orgId).length));
  return m ? { acceptanceId: m[1] as string, object: m[2] as string } : null;
}

/** The prefix a sweep lists to find objects no row owns. */
export const signaturePrefix = (orgId: string): string => `orgs/${orgId}/agreements/`;

/** The AAD of the envelope: the writer, the reader and keys.rewrap (rewrap-tables.ts) all use it. */
export const signatureAad = (acceptanceId: string, orgId: string): string =>
  credentialAad(acceptanceId, orgId, 'agreement-signature');

export const MAX_SIGNATURE_BYTES = 65_536;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const hasPngMagic = (b: Uint8Array): boolean => PNG_MAGIC.every((v, i) => b[i] === v);

/** What the acceptance row stores next to the object: its key and the envelope that opens it. */
export interface SignatureColumns {
  signatureKey: string;
  object: string;
  kekVersion: number;
  wrappedDek: Uint8Array;
  iv: Uint8Array;
}

/** The envelope columns of a stored row, as the repo reads them. */
export interface SignatureEnvelope {
  object: string;
  kekVersion: number;
  wrappedDek: Uint8Array;
  iv: Uint8Array;
}

/**
 * Encrypts the PNG under its acceptance's AAD, stores the ciphertext under a fresh object name, and returns the
 * columns the acceptance row holds. A non-PNG or a PNG over 64 KiB throws before anything is written. An
 * acceptance that already holds a signature throws. When the row exists without one, the row is claimed by
 * compare-and-set on `signature_object IS NULL`: a loser deletes its own object and throws, so racing calls leave
 * one object and one winner. With no row yet the caller inserts these columns in the same request (a lost insert
 * means deleting `signatureKey`); K6b mints the acceptance id itself on every attempt.
 */
export async function putSignature(
  ctx: ServiceContext,
  input: { orgId: string; acceptanceId: string; png: Uint8Array },
): Promise<SignatureColumns> {
  const { orgId, acceptanceId, png } = input;
  if (png.length > MAX_SIGNATURE_BYTES || !hasPngMagic(png))
    throw new RangeError('The signature is not a PNG within 64 KiB.');
  const state = await signatureRowState(ctx.env.DB, orgId, acceptanceId);
  if (state === 'held') throw new Error('The acceptance already holds a signature.');
  const sealed = await encryptSecret(
    await loadKekRing(ctx.env),
    png,
    signatureAad(acceptanceId, orgId),
  );
  const object = ctx.ids.token();
  const key = signatureKey(orgId, acceptanceId, object);
  await ctx.env.BUCKET.put(key, sealed.ciphertext);
  const columns = {
    signatureKey: key,
    object,
    kekVersion: sealed.kekVersion,
    wrappedDek: sealed.wrappedDek,
    iv: sealed.iv,
  };
  if (state === 'open') {
    let won = false;
    try {
      won = await claimSignatureRow(ctx.env.DB, orgId, acceptanceId, columns);
    } catch (error) {
      await ctx.env.BUCKET.delete(key);
      throw error;
    }
    if (!won) {
      await ctx.env.BUCKET.delete(key);
      throw new Error('The acceptance already holds a signature.');
    }
  }
  return columns;
}

/** The decrypted PNG, or null when the object is gone. Opens only under the acceptance's own AAD, from the key built here. */
export async function getSignature(
  ctx: ServiceContext,
  input: { orgId: string; acceptanceId: string } & SignatureEnvelope,
): Promise<Uint8Array | null> {
  const object = await ctx.env.BUCKET.get(
    signatureKey(input.orgId, input.acceptanceId, input.object),
  );
  if (!object) return null;
  const png = await decryptSecret(
    await loadKekRing(ctx.env),
    {
      kekVersion: input.kekVersion,
      wrappedDek: input.wrappedDek,
      iv: input.iv,
      ciphertext: new Uint8Array(await object.arrayBuffer()),
    },
    signatureAad(input.acceptanceId, input.orgId),
  );
  if (!hasPngMagic(png)) throw new RangeError('The stored signature is not a PNG.');
  return png;
}

/** Removes the objects in one call; a missing one counts as deleted. A failure throws, so nothing is marked. */
export async function deleteSignatures(ctx: ServiceContext, keys: string[]): Promise<void> {
  if (keys.length > 0) await ctx.env.BUCKET.delete(keys);
}
