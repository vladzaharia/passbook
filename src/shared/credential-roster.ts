import {
  CANDIDATE_LIMIT,
  type CredentialManifest,
  CredentialManifestSchema,
  type CredentialPage,
  type CredentialRoster,
  CredentialRosterSchema,
  type CredentialSubject,
  type RosterAnchor,
  RosterAnchorSchema,
  SUBJECT_LIMIT,
  SUBJECT_PAGE_SIZE,
  SUBJECT_TTL_MS,
} from './contracts/credential-roster.ts';
import { verifyRecordSnapshot } from './credential-offline.ts';
import { bytesToHex, hexToBytes, recordFromBase64Url } from './tag-record.ts';

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const hash = async (value: unknown) =>
  bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(value))));
export const credentialPageDigest = (page: CredentialPage) =>
  hash([
    'PBTR-PAGE-1',
    page.index,
    page.subjects.map((s) => [
      s.k,
      s.r,
      s.generation,
      s.until,
      s.permit,
      s.p.map((p) => [p.h, p.t]),
    ]),
  ]);
export const rosterMessage = (manifest: CredentialManifest) =>
  bytes(['PBTR-ROSTER-1', CredentialManifestSchema.parse(manifest)]);

export interface RosterPosition {
  scannerId: string;
  scopeKey: string;
  generation: number;
  audience: string;
  floor: number;
  watermark: number;
}

export interface VerifiedRoster {
  anchor: RosterAnchor;
  manifest: CredentialManifest;
  subjects: ReadonlyMap<string, CredentialSubject>;
  snapshot: CredentialRoster['snapshot'];
}

export async function credentialPages(subjects: CredentialSubject[]) {
  if (
    subjects.length > SUBJECT_LIMIT ||
    subjects.reduce((n, s) => n + s.p.length, 0) > CANDIDATE_LIMIT
  )
    return null;
  const pages: CredentialPage[] = [];
  for (let offset = 0; offset < subjects.length; offset += SUBJECT_PAGE_SIZE)
    pages.push({
      index: pages.length,
      subjects: subjects.slice(offset, offset + SUBJECT_PAGE_SIZE),
    });
  return { pages, pageDigests: await Promise.all(pages.map(credentialPageDigest)) };
}

async function complete(manifest: CredentialManifest, pages: CredentialPage[]) {
  if (
    (manifest.standalone && (manifest.count !== 0 || pages.length !== 0)) ||
    manifest.pageDigests.length !== pages.length ||
    Math.ceil(manifest.count / SUBJECT_PAGE_SIZE) !== pages.length
  )
    return null;
  const map = new Map<string, CredentialSubject>();
  let previous = '';
  let candidates = 0;
  const records = new Set<string>();
  for (const [i, page] of pages.entries()) {
    const size = Math.min(SUBJECT_PAGE_SIZE, manifest.count - map.size);
    if (
      page.index !== i ||
      page.subjects.length !== size ||
      (await credentialPageDigest(page)) !== manifest.pageDigests[i]
    )
      return null;
    for (const s of page.subjects) {
      candidates += s.p.length;
      if (
        candidates > CANDIDATE_LIMIT ||
        s.k <= previous ||
        records.has(s.r) ||
        s.until <= manifest.issuedAt ||
        s.until > manifest.expiresAt ||
        !s.p.length ||
        s.p.some((p) => p.t >= manifest.resources.length) ||
        new Set(s.p.map((p) => p.h)).size !== s.p.length
      )
        return null;
      previous = s.k;
      map.set(s.k, s);
      records.add(s.r);
    }
  }
  return map.size === manifest.count ? map : null;
}

/** Anchor and position come from authenticated pairing and the last successful refresh. */
export async function verifyCredentialRoster(
  input: unknown,
  pinned: RosterAnchor,
  at: number,
  expected: RosterPosition,
): Promise<VerifiedRoster | null> {
  const parsed = CredentialRosterSchema.safeParse(input);
  const known = RosterAnchorSchema.safeParse(pinned);
  if (
    !parsed.success ||
    !known.success ||
    !Number.isSafeInteger(at) ||
    !Number.isSafeInteger(expected.floor) ||
    at < expected.floor
  )
    return null;
  const anchor = known.data;
  const { manifest: m, pages, snapshot, signature } = parsed.data;
  if (
    Boolean(m.standalone) !== Boolean(m.standalonePermit) ||
    Boolean(m.standalone) !== Boolean(m.standaloneDay) ||
    m.scannerId !== expected.scannerId ||
    m.generation !== expected.generation ||
    m.scopeKey !== expected.scopeKey ||
    m.scope.audience !== expected.audience ||
    JSON.stringify(m.scope) !== JSON.stringify(anchor.trust.scope) ||
    m.signer !== anchor.signingKey.kid ||
    m.seal.x === anchor.signingKey.x ||
    anchor.trust.keys.some(
      (k) => k.publicKey === anchor.signingKey.x || k.publicKey === m.seal.x,
    ) ||
    at < m.issuedAt ||
    at >= m.expiresAt ||
    m.expiresAt - m.issuedAt > SUBJECT_TTL_MS ||
    m.issuedAt < snapshot.issuedAt ||
    m.expiresAt > snapshot.expiresAt ||
    m.policyDigest !== (await hash(snapshot))
  )
    return null;
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      recordFromBase64Url(anchor.signingKey.x) as BufferSource,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    if (
      !(await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        hexToBytes(signature) as BufferSource,
        rosterMessage(m),
      ))
    )
      return null;
  } catch (error) {
    if (error instanceof DOMException || error instanceof TypeError) return null;
    throw error;
  }
  const trusted = await verifyRecordSnapshot(snapshot, anchor.trust, at, expected.watermark);
  if (!trusted) return null;
  const subjects = await complete(m, pages);
  const denied = new Set(trusted.denials.map((d) => d.subjectDigest));
  if (!subjects || [...subjects.values()].some((s) => denied.has(s.r))) return null;
  return { anchor, manifest: m, subjects, snapshot: trusted };
}
