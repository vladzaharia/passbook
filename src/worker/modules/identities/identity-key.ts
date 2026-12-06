import { derFromPem } from '../../../passkit/sign/index.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import type { AppEnv } from '../../platform/env.ts';
import { AppError, NotFoundError, UnavailableError } from '../../platform/errors.ts';
import { createLogger } from '../../platform/log.ts';
import { getCredentialBlob, type IdentityRow } from './repo.ts';

// Imported non-extractable signing keys per isolate, keyed by credential, certificate fingerprint and identity
// revision, kept for ten minutes. The PEM text is never cached.
const KEY_TTL_MS = 10 * 60_000;
const keyCache = new Map<string, { key: CryptoKey; until: number }>();

export function clearIdentityKeyCache(): void {
  keyCache.clear();
}

function dropExpiredKeys(now: number): void {
  for (const [key, entry] of keyCache) if (entry.until <= now) keyCache.delete(key);
}

const notFound = () => new NotFoundError('Signing identity not found.', 'IDENTITY_NOT_FOUND');

/** Decrypts the private key PEM of a DB identity, uncached. Throws if the credential is missing or unreadable. */
export async function openIdentityKeyPem(env: AppEnv, row: IdentityRow): Promise<string> {
  if (!row.credential_id) throw notFound();
  const credentialId = row.credential_id;
  const blob = await getCredentialBlob(env.DB, credentialId);
  if (!blob) throw notFound();
  try {
    return await decryptSecretText(
      await loadKekRing(env),
      {
        kekVersion: blob.kek_version,
        iv: new Uint8Array(blob.iv),
        wrappedDek: new Uint8Array(blob.wrapped_dek),
        ciphertext: new Uint8Array(blob.ciphertext),
      },
      credentialAad(credentialId, row.org_id, 'pass_signer'),
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new UnavailableError('The signing key cannot be decrypted.', 'IDENTITY_KEY_UNREADABLE');
  }
}

/** The non-extractable signing key of a DB identity, imported once per isolate and cached for ten minutes. */
export async function loadIdentityKey(
  env: AppEnv,
  row: IdentityRow,
  now: () => number = Date.now,
): Promise<CryptoKey> {
  if (!row.credential_id) throw notFound();
  // `revision` moves on every change to the identity row, so a rotated or retired identity misses at once.
  const prefix = `${row.credential_id}:${row.cert_sha256}:`;
  const cacheKey = `${prefix}${row.revision}`;
  dropExpiredKeys(now());
  const cached = keyCache.get(cacheKey);
  if (cached !== undefined) return cached.key;
  for (const stale of keyCache.keys()) if (stale.startsWith(prefix)) keyCache.delete(stale);
  const pem = await openIdentityKeyPem(env, row);
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'pkcs8',
      derFromPem(pem),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } catch (error) {
    createLogger().error('identity.key_import_failed', {
      code: 'IDENTITY_KEY_UNREADABLE',
      identityId: row.id,
      reason: error instanceof Error ? error.name : 'unknown',
    });
    throw new UnavailableError(
      'The signing key is not a usable RSA key.',
      'IDENTITY_KEY_UNREADABLE',
    );
  }
  // Settled values only: a promise created in one request cannot be awaited from another.
  dropExpiredKeys(now());
  keyCache.set(cacheKey, { key, until: now() + KEY_TTL_MS });
  return key;
}
