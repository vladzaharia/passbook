import {
  type CredentialOfflineScope,
  type RecordCatalog,
  type RecordPublicKey,
  type RecordSnapshot,
  RecordSnapshotSchema,
  type RecordTrust,
  RecordTrustSchema,
} from './contracts/credential-offline.ts';
import { bytesToHex, hexToBytes } from './tag-record.ts';

const text = new TextEncoder();
const bytes = (value: unknown) => text.encode(JSON.stringify(value));
const buffer = (value: Uint8Array) => value as BufferSource;
const sign = { name: 'ECDSA', hash: 'SHA-256' };
const digest = async (value: unknown) =>
  bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer(bytes(value)))));

const scopeOf = (scope: CredentialOfflineScope) => [
  scope.orgId,
  scope.mode,
  scope.audience,
  scope.profile,
  scope.epoch,
];
const fields = (key: RecordPublicKey) => [
  key.purpose,
  key.kid,
  key.publicKey,
  key.validFrom,
  key.validUntil,
  key.retireAfter,
];
export const trustDigest = (trust: RecordTrust) =>
  digest(['PBTR-TRUST-1', scopeOf(trust.scope), trust.keys.map(fields)]);

function catalogFields(catalog: RecordCatalog) {
  return [
    scopeOf(catalog.scope),
    catalog.version,
    catalog.validFrom,
    catalog.validUntil,
    catalog.products.map((p) => [
      p.product,
      p.resource,
      p.purpose,
      p.action,
      p.rosterRequired,
      p.risk,
      p.minimumProof,
      p.validFrom,
      p.validUntil,
      ...(p.exposureCap === undefined ? [] : [p.exposureCap]),
    ]),
  ];
}

export const catalogInput = (catalog: RecordCatalog, kid: number) =>
  bytes(['PBTR-CATALOG-1', kid, catalogFields(catalog)]);

export const dictionaryDigest = (catalogs: RecordSnapshot['catalogs']) =>
  digest([
    'PBTR-DICTIONARY-1',
    catalogs.map((c) => [catalogFields(c.catalog), c.kid, c.signature]),
  ]);

export const snapshotInput = (snapshot: Omit<RecordSnapshot, 'signature'>) =>
  bytes([
    'PBTR-SNAPSHOT-1',
    scopeOf(snapshot.scope),
    snapshot.kid,
    snapshot.issuedAt,
    snapshot.expiresAt,
    snapshot.trustDigest,
    snapshot.dictionaryDigest,
    snapshot.subjectsDigest,
    snapshot.denialWatermark,
    snapshot.denials.map((d) => [d.ordinal, d.subjectDigest, d.effectiveAt]),
  ]);

export async function recordPublicKey(key: RecordPublicKey): Promise<CryptoKey> {
  const raw = Uint8Array.from(
    atob(`${key.publicKey.replaceAll('-', '+').replaceAll('_', '/')}=`),
    (c) => c.charCodeAt(0),
  );
  return crypto.subtle.importKey(
    'raw',
    buffer(raw),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
}

function strictOrder(items: number[]) {
  return items.every((value, i) => i === 0 || value > (items[i - 1] ?? -1));
}

export async function validRecordTrust(trust: RecordTrust) {
  if (!strictOrder(trust.keys.map((k) => k.kid))) return false;
  if (new Set(trust.keys.map((k) => k.publicKey)).size !== trust.keys.length) return false;
  if (new Set(trust.keys.map((k) => k.purpose)).size !== 3) return false;
  if (trust.keys.some((k) => k.validFrom >= k.validUntil || k.retireAfter < k.validUntil))
    return false;
  try {
    await Promise.all(trust.keys.map(recordPublicKey));
    return true;
  } catch {
    return false;
  }
}

export function trustedKey(
  trust: RecordTrust,
  purpose: RecordPublicKey['purpose'],
  kid: number,
  at: number,
) {
  return trust.keys.find(
    (k) => k.purpose === purpose && k.kid === kid && k.validFrom <= at && at < k.validUntil,
  );
}

export function validCatalog(catalog: RecordCatalog) {
  if (
    catalog.validFrom >= catalog.validUntil ||
    !strictOrder(catalog.products.map((p) => p.product))
  )
    return false;
  return catalog.products.every(
    (p) =>
      p.validFrom >= catalog.validFrom &&
      p.validUntil <= catalog.validUntil &&
      p.validFrom < p.validUntil &&
      (p.rosterRequired
        ? p.exposureCap === undefined
        : catalog.scope.profile === 'basic' &&
          p.risk === 'repeatable' &&
          p.minimumProof === 'record' &&
          p.action === 'check-in' &&
          p.purpose === 'admission' &&
          p.exposureCap !== undefined) &&
      (p.minimumProof === 'record' || catalog.scope.profile === 'sun'),
  );
}

async function matches(key: RecordPublicKey, message: Uint8Array, signature: string) {
  try {
    return await crypto.subtle.verify(
      sign,
      await recordPublicKey(key),
      buffer(hexToBytes(signature)),
      buffer(message),
    );
  } catch {
    return false;
  }
}

/** The trust argument is a locally approved anchor. Neither a tag nor a snapshot may choose it. */
export async function verifyRecordSnapshot(
  candidate: unknown,
  trust: RecordTrust,
  now: number,
  minimumWatermark: number,
): Promise<RecordSnapshot | null> {
  const parsed = RecordSnapshotSchema.safeParse(candidate);
  if (!parsed.success || !RecordTrustSchema.safeParse(trust).success || !Number.isSafeInteger(now))
    return null;
  if (
    !(await validRecordTrust(trust)) ||
    !Number.isSafeInteger(minimumWatermark) ||
    minimumWatermark < 0
  )
    return null;
  const snapshot = parsed.data;
  if (
    snapshot.issuedAt > now ||
    snapshot.expiresAt <= now ||
    snapshot.expiresAt - snapshot.issuedAt > 8 * 3_600_000
  )
    return null;
  if (
    snapshot.denialWatermark < minimumWatermark ||
    snapshot.denials.length !== snapshot.denialWatermark ||
    snapshot.denials.some((d, i) => d.ordinal !== i + 1 || d.effectiveAt > snapshot.issuedAt)
  )
    return null;
  if (
    snapshot.trustDigest !== (await trustDigest(trust)) ||
    snapshot.trustDigest !== (await trustDigest(snapshot)) ||
    snapshot.dictionaryDigest !== (await dictionaryDigest(snapshot.catalogs))
  )
    return null;
  const signer = trustedKey(trust, 'snapshot', snapshot.kid, snapshot.issuedAt);
  if (
    !signer ||
    signer.validUntil < snapshot.expiresAt ||
    !(await matches(signer, snapshotInput(snapshot), snapshot.signature))
  )
    return null;
  if (!strictOrder(snapshot.catalogs.map((c) => c.catalog.version))) return null;
  for (const signed of snapshot.catalogs) {
    const { catalog, kid, signature } = signed;
    const key = trustedKey(trust, 'catalog', kid, catalog.validFrom);
    if (
      !key ||
      key.validUntil < catalog.validUntil ||
      !validCatalog(catalog) ||
      JSON.stringify(scopeOf(catalog.scope)) !== JSON.stringify(scopeOf(trust.scope)) ||
      !(await matches(key, catalogInput(catalog, kid), signature))
    )
      return null;
  }
  return snapshot;
}
