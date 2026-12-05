import { derFromPem } from '../../../passkit/sign/index.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import type { AppEnv } from '../../platform/env.ts';
import { AppError, ConflictError, NotFoundError, UnavailableError } from '../../platform/errors.ts';
import { createLogger } from '../../platform/log.ts';
import { orderedCandidates, requireBrandOf } from './brand-order.ts';
import {
  envIdentityPresent,
  type IdentityResolver,
  intermediatePem,
  type PeekedIdentity,
  PLATFORM_IDENTITY_ID,
  type ResolvedIdentity,
  readEnvIdentity,
} from './env-identity.ts';
import { getCredentialBlob, getDefaultRow, getIdentityRow, type IdentityRow } from './repo.ts';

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

export function apnsBindingPresent(env: AppEnv, binding: string | null): boolean {
  if (binding === null) return false;
  const value = (env as unknown as Record<string, { fetch?: unknown } | undefined>)[binding];
  return typeof value?.fetch === 'function';
}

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
  const cacheKey = `${row.credential_id}:${row.cert_sha256}:${row.revision}`;
  dropExpiredKeys(now());
  const cached = keyCache.get(cacheKey);
  if (cached !== undefined) return cached.key;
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
  } catch {
    throw new UnavailableError('The signing key cannot be decrypted.', 'IDENTITY_KEY_UNREADABLE');
  }
  // Settled values only: a promise created in one request cannot be awaited from another.
  dropExpiredKeys(now());
  keyCache.set(cacheKey, { key, until: now() + KEY_TTL_MS });
  return key;
}

export function platformEnvMismatch(
  identity: Pick<ResolvedIdentity, 'passTypeIdentifier' | 'teamIdentifier'>,
  row: Pick<IdentityRow, 'pass_type_identifier' | 'team_identifier'>,
): boolean {
  return (
    identity.passTypeIdentifier !== row.pass_type_identifier ||
    identity.teamIdentifier !== row.team_identifier
  );
}

// Every refused sign would log; once per 50 per isolate keeps a bad deploy loud but not flooding.
let mismatchRefusals = 0;
export function resetEnvMismatchLog(): void {
  mismatchRefusals = 0;
}
function noteEnvMismatch(identity: ResolvedIdentity, row: IdentityRow): void {
  if (mismatchRefusals++ % 50 !== 0) return;
  createLogger().error('identity.platform_env_mismatch', {
    code: 'IDENTITY_PLATFORM_ENV_MISMATCH',
    identityId: row.id,
    rowPassType: row.pass_type_identifier,
    envPassType: identity.passTypeIdentifier,
  });
}

/**
 * The row can no longer sign or push its passes: the legacy platform row, after the default moved on (it issues no
 * new passes) and its env material was removed. `issuing = 0` alone only stops new passes: the identity still
 * updates the ones it has until this holds. Resolving such a row refuses with `IDENTITY_RETIRED`.
 */
export function identityRetired(env: AppEnv, row: IdentityRow): boolean {
  return (
    row.source === 'env' &&
    row.id === PLATFORM_IDENTITY_ID &&
    row.issuing === 0 &&
    !envIdentityPresent(env)
  );
}

export async function resolveRow(env: AppEnv, row: IdentityRow): Promise<ResolvedIdentity> {
  if (row.source === 'env') {
    if (row.id !== PLATFORM_IDENTITY_ID)
      throw new NotFoundError('Signing identity is not configured.', 'IDENTITY_NOT_CONFIGURED');
    // The default moved on and the env material was removed: a retired row says so, not "not configured".
    if (identityRetired(env, row)) {
      createLogger().warn('identity.platform_retired', {
        code: 'IDENTITY_RETIRED',
        identityId: row.id,
      });
      throw new ConflictError('This signing identity no longer issues passes.', 'IDENTITY_RETIRED');
    }
    const identity = readEnvIdentity(env);
    // Installed passes key on the row's pass type and team: never sign them as anything else.
    if (platformEnvMismatch(identity, row)) {
      noteEnvMismatch(identity, row);
      throw new UnavailableError(
        'The platform signing identity does not match its configuration.',
        'IDENTITY_PLATFORM_ENV_MISMATCH',
      );
    }
    return { ...identity, label: row.label, nfcEnabled: row.nfc_enabled === 1 };
  }
  if (!row.cert_pem) throw notFound();
  return {
    id: row.id,
    orgId: row.org_id,
    label: row.label,
    passTypeIdentifier: row.pass_type_identifier,
    teamIdentifier: row.team_identifier,
    nfcEnabled: row.nfc_enabled === 1,
    apnsBinding: apnsBindingPresent(env, row.apns_binding) ? row.apns_binding : null,
    material: {
      certificate: row.cert_pem,
      privateKey: await loadIdentityKey(env, row),
      intermediate: intermediatePem(env),
    },
  };
}

/** Why an identity cannot sign new passes, or null. */
async function refusal(env: AppEnv, id: string, now: number): Promise<ConflictError | null> {
  const row = await getIdentityRow(env.DB, id);
  if (!row) return null;
  if (row.issuing === 0)
    return new ConflictError('This signing identity no longer issues passes.', 'IDENTITY_RETIRED');
  if (row.not_after !== null && row.not_after <= now)
    return new ConflictError(
      'The signing certificate has expired. Renew it before issuing passes.',
      'IDENTITY_EXPIRED',
    );
  return null;
}

/** The identity new platform-owned passes sign with: the default platform row, else the env one. */
export async function resolveDefaultPlatform(env: AppEnv): Promise<ResolvedIdentity> {
  const row = await getDefaultRow(env.DB);
  if (row && row.org_id === null && row.purpose === 'passes') return resolveRow(env, row);
  return createDbIdentityResolver(env).platform();
}

export function createDbIdentityResolver(env: AppEnv): IdentityResolver {
  const platform = async () => {
    const row = await getIdentityRow(env.DB, PLATFORM_IDENTITY_ID);
    return row ? resolveRow(env, row) : readEnvIdentity(env);
  };

  const byId = async (id: string): Promise<ResolvedIdentity> => {
    if (id === PLATFORM_IDENTITY_ID) return platform();
    const row = await getIdentityRow(env.DB, id);
    if (!row) throw notFound();
    return resolveRow(env, row);
  };

  /** The row an id names, without its key: the legacy id stands for the env identity when it has no row. */
  const peekRow = async (
    id: string,
  ): Promise<PeekedIdentity & { orgId: string | null; purpose: string }> => {
    const row = await getIdentityRow(env.DB, id);
    const legacy =
      id === PLATFORM_IDENTITY_ID && envIdentityPresent(env) ? readEnvIdentity(env) : null;
    if (row) {
      if (row.source !== 'env' && !row.cert_pem) throw notFound();
      return {
        id: row.id,
        orgId: row.org_id,
        purpose: row.purpose,
        // The legacy row signs with the env material; any other env row is not configured, as `resolveRow` says.
        certificate: row.source === 'env' ? (legacy?.material.certificate ?? null) : row.cert_pem,
        passTypeIdentifier: row.pass_type_identifier,
        teamIdentifier: row.team_identifier,
      };
    }
    if (legacy)
      return {
        id,
        orgId: null,
        purpose: 'passes',
        certificate: legacy.material.certificate,
        passTypeIdentifier: legacy.passTypeIdentifier,
        teamIdentifier: legacy.teamIdentifier,
      };
    throw notFound();
  };

  const peeked = (meta: Awaited<ReturnType<typeof peekRow>>): PeekedIdentity => ({
    id: meta.id,
    certificate: meta.certificate ?? null,
    ...(meta.passTypeIdentifier ? { passTypeIdentifier: meta.passTypeIdentifier } : {}),
    ...(meta.teamIdentifier ? { teamIdentifier: meta.teamIdentifier } : {}),
  });

  return {
    platform,
    byId,
    byRow: (row) => resolveRow(env, row),
    async peekById(id) {
      return peeked(await peekRow(id));
    },
    async peekForOrg(orgId, identityId, now, opts) {
      const scoped = async (id: string) => {
        const meta = await peekRow(id);
        if (meta.purpose !== 'passes') throw notFound();
        if (meta.orgId !== null && meta.orgId !== orgId) throw notFound();
        return peeked(meta);
      };
      if (identityId) {
        const found = await scoped(identityId);
        await requireBrandOf(env.DB, found.id, opts);
        const refused = await refusal(env, found.id, now);
        if (refused) throw refused;
        return found;
      }
      for (const candidate of await orderedCandidates(env.DB, orgId, opts)) {
        const refused = await refusal(env, candidate, now);
        if (!refused) return scoped(candidate);
        if (refused.code !== 'IDENTITY_RETIRED') {
          await scoped(candidate);
          throw refused;
        }
      }
      const fallback = await getDefaultRow(env.DB);
      if (fallback && fallback.purpose !== 'passes') throw notFound();
      if (fallback && (fallback.org_id === null || fallback.org_id === orgId)) {
        if (!(await refusal(env, fallback.id, now))) {
          return peeked(await peekRow(fallback.id));
        }
      }
      const platformRow = await peekRow(PLATFORM_IDENTITY_ID);
      const refused = await refusal(env, platformRow.id, now);
      if (refused) throw refused;
      return peeked(platformRow);
    },
    async forOrg(orgId, identityId, now, opts) {
      // An org may use its own identities and global ones, never another org's.
      const scoped = async (id: string) => {
        // A platform-only identity (device test) is no org's to use, named or defaulted: refuse before decrypting.
        const row = id === PLATFORM_IDENTITY_ID ? null : await getIdentityRow(env.DB, id);
        if (row && row.purpose !== 'passes') throw notFound();
        const identity = await byId(id);
        if (identity.orgId !== null && identity.orgId !== orgId) throw notFound();
        return identity;
      };
      // A named identity is refused when it cannot issue; defaults fall through to the next one.
      if (identityId) {
        const identity = await scoped(identityId);
        await requireBrandOf(env.DB, identity.id, opts);
        const refused = await refusal(env, identity.id, now);
        if (refused) throw refused;
        return identity;
      }
      for (const candidate of await orderedCandidates(env.DB, orgId, opts)) {
        // The refusal comes before the material: a retired legacy row whose env material is gone cannot resolve.
        const refused = await refusal(env, candidate, now);
        if (!refused) return scoped(candidate);
        // Only a retired one hands over to the next: a pass never changes identity, so an expired
        // brand or org ID must refuse instead of quietly issuing under another pass type.
        if (refused.code !== 'IDENTITY_RETIRED') {
          await scoped(candidate);
          throw refused;
        }
      }
      const fallback = await getDefaultRow(env.DB);
      if (fallback && fallback.purpose !== 'passes') throw notFound();
      if (fallback && (fallback.org_id === null || fallback.org_id === orgId)) {
        const identity = await resolveRow(env, fallback);
        if (!(await refusal(env, identity.id, now))) return identity;
      }
      const identity = await platform();
      const refused = await refusal(env, identity.id, now);
      if (refused) throw refused;
      return identity;
    },
  };
}
