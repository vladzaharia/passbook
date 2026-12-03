import { credentialAad, decryptSecret, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * The R2 key of one acceptance's signature at one generation, always built here, never read from a row. A
 * reseal (keys/reseal.ts) writes the next generation and deletes the one it read; the row names the live one.
 */
export const signatureKey = (orgId: string, acceptanceId: string, gen = 1): string =>
  `orgs/${orgId}/agreements/${acceptanceId}.${gen}.sig`;

/** The acceptance id and generation an object key under the prefix names, or null for anything else. */
export function parseSignatureKey(
  orgId: string,
  key: string,
): { acceptanceId: string; gen: number } | null {
  const m = /^(.+)\.(\d+)\.sig$/.exec(key.slice(signaturePrefix(orgId).length));
  return m ? { acceptanceId: m[1] as string, gen: Number(m[2]) } : null;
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
  gen: 1;
  kekVersion: number;
  wrappedDek: Uint8Array;
  iv: Uint8Array;
}

/** The envelope columns of a stored row, as the repo reads them. */
export interface SignatureEnvelope {
  gen: number;
  kekVersion: number;
  wrappedDek: Uint8Array;
  iv: Uint8Array;
}

/**
 * Encrypts the PNG under its acceptance's AAD, stores the ciphertext, and returns the columns the caller
 * stores on the acceptance row. A non-PNG or a PNG over 64 KiB throws before anything is written, and so does an
 * acceptance that already holds key data (a second write would orphan the first object); a failed put throws.
 */
export async function putSignature(
  ctx: ServiceContext,
  input: { orgId: string; acceptanceId: string; png: Uint8Array },
): Promise<SignatureColumns> {
  const { orgId, acceptanceId, png } = input;
  if (png.length > MAX_SIGNATURE_BYTES || !hasPngMagic(png))
    throw new RangeError('The signature is not a PNG within 64 KiB.');
  if (
    await first(
      ctx.env.DB,
      'SELECT 1 AS x FROM scan_agreement_acceptances WHERE id = ? AND kek_version IS NOT NULL',
      [acceptanceId],
    )
  )
    throw new Error('The acceptance already holds a signature.');
  const sealed = await encryptSecret(
    await loadKekRing(ctx.env),
    png,
    signatureAad(acceptanceId, orgId),
  );
  const key = signatureKey(orgId, acceptanceId);
  await ctx.env.BUCKET.put(key, sealed.ciphertext);
  return {
    signatureKey: key,
    gen: 1,
    kekVersion: sealed.kekVersion,
    wrappedDek: sealed.wrappedDek,
    iv: sealed.iv,
  };
}

/** The decrypted PNG, or null when the object is gone. Opens only under the acceptance's own AAD, from the key built here. */
export async function getSignature(
  ctx: ServiceContext,
  input: { orgId: string; acceptanceId: string } & SignatureEnvelope,
): Promise<Uint8Array | null> {
  const object = await ctx.env.BUCKET.get(signatureKey(input.orgId, input.acceptanceId, input.gen));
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
