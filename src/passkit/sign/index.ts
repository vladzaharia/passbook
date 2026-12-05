import * as asn1 from 'asn1js';
import * as pki from 'pkijs';
import type { Json, SigningMaterial } from '../types.ts';
import { hex, sha1Hex } from './sha1.ts';

export { sha1Hex };

const DATA_OID = '1.2.840.113549.1.7.1';
const SIGNED_DATA_OID = '1.2.840.113549.1.7.2';
const UID_OID = '0.9.2342.19200300.100.1.1';
const OU_OID = '2.5.4.11';
const CN_OID = '2.5.4.3';

export interface SignedPass {
  /** Every file that goes into the .pkpass: assets, pass.json, manifest.json, signature. */
  files: Record<string, Uint8Array>;
  /** name -> SHA-1 hex, as written to manifest.json. */
  manifest: Record<string, string>;
  /** CRC-32 of the files whose value was supplied; the packager computes the rest. */
  crc32?: Record<string, number>;
}

export interface CertificateInfo {
  passTypeIdentifier: string | undefined;
  teamIdentifier: string | undefined;
  commonName: string | undefined;
  notBefore: Date;
  notAfter: Date;
  sha256: string;
}

const encoder = new TextEncoder();

/** A signing refusal with a stable code, so a caller can log which check failed without reading the message. */
class SigningError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SigningError';
    this.code = code;
  }
}

export function derFromPem(pem: string): ArrayBuffer {
  const body = pem.replace(/-----[^-]+-----|\s/g, '');
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return bytes.buffer;
}

function certificateFromPem(pem: string): pki.Certificate {
  const parsed = asn1.fromBER(derFromPem(pem));
  if (parsed.offset === -1) throw new Error('Invalid signing certificate');
  return new pki.Certificate({ schema: parsed.result });
}

function subjectValue(cert: pki.Certificate, oid: string): string | undefined {
  const value = cert.subject.typesAndValues.find((v) => v.type === oid)?.value.valueBlock.value;
  return typeof value === 'string' ? value : undefined;
}

export async function certificateInfo(pem: string): Promise<CertificateInfo> {
  const cert = certificateFromPem(pem);
  return {
    passTypeIdentifier: subjectValue(cert, UID_OID),
    teamIdentifier: subjectValue(cert, OU_OID),
    commonName: subjectValue(cert, CN_OID),
    notBefore: cert.notBefore.value,
    notAfter: cert.notAfter.value,
    sha256: hex(await crypto.subtle.digest('SHA-256', derFromPem(pem))),
  };
}

function webCrypto(): pki.ICryptoEngine {
  return new pki.CryptoEngine({
    name: 'WebCrypto',
    crypto,
    subtle: crypto.subtle,
  }) as unknown as pki.ICryptoEngine;
}

const chainChecks = new Map<string, Promise<boolean>>();

/** The RSA check of signer against WWDR is the same on every call; validity dates are not cached. */
function chainIsValid(
  material: Pick<SigningMaterial, 'certificate' | 'intermediate'>,
  signer: pki.Certificate,
  intermediate: pki.Certificate,
  engine: pki.ICryptoEngine,
): Promise<boolean> {
  const key = `${material.certificate}\n${material.intermediate}`;
  let result = chainChecks.get(key);
  if (!result) {
    if (chainChecks.size >= 16) chainChecks.clear();
    result = signer.verify(intermediate, engine);
    chainChecks.set(key, result);
    result.catch(() => chainChecks.delete(key));
  }
  return result;
}

// A rotated or retired key stops signing here after the TTL; owner a1 (blue-team low-c5).
const SIGNING_KEY_TTL_MS = 10 * 60_000;
const signingKeys = new Map<string, { key: Promise<CryptoKey>; until: number }>();

/** Non-extractable key import, cached per isolate by key fingerprint. A CryptoKey is used as is. */
async function importSigningKey(material: SigningMaterial): Promise<CryptoKey> {
  const { privateKey } = material;
  if (typeof privateKey !== 'string') return privateKey;
  const fingerprint = hex(await crypto.subtle.digest('SHA-256', encoder.encode(privateKey)));
  const now = Date.now();
  for (const [id, entry] of signingKeys) if (entry.until <= now) signingKeys.delete(id);
  let key = signingKeys.get(fingerprint)?.key;
  if (!key) {
    key = crypto.subtle.importKey(
      'pkcs8',
      derFromPem(privateKey),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    signingKeys.set(fingerprint, { key, until: now + SIGNING_KEY_TTL_MS });
    key.catch(() => signingKeys.delete(fingerprint));
  }
  return key;
}

/** manifest.json for the given files. `precomputed` skips hashing for entries whose SHA-1 is known. */
export async function buildManifest(
  files: Record<string, Uint8Array>,
  precomputed: Record<string, string> = {},
): Promise<{ manifest: Record<string, string>; bytes: Uint8Array }> {
  const manifest: Record<string, string> = {};
  for (const name of Object.keys(files).sort()) {
    const bytes = files[name];
    if (!bytes) continue;
    manifest[name] = precomputed[name] ?? (await sha1Hex(bytes));
  }
  return { manifest, bytes: encoder.encode(JSON.stringify(manifest)) };
}

/**
 * Every check `signManifest` makes before it signs: the certificate and the WWDR intermediate are current, the
 * intermediate issued the certificate, the certificate is for the identity the pass names (when given), and the
 * RSA chain verifies. Throws a SigningError with a stable `code`; touches no private key.
 */
export async function assertCanSign(
  material: Pick<SigningMaterial, 'certificate' | 'intermediate'>,
  options: {
    now?: Date;
    expectedIdentity?: { passTypeIdentifier: string; teamIdentifier: string };
  } = {},
): Promise<{ signer: pki.Certificate; intermediate: pki.Certificate }> {
  const now = options.now ?? new Date();
  const signer = certificateFromPem(material.certificate);
  const intermediate = certificateFromPem(material.intermediate);
  if (signer.notBefore.value > now || signer.notAfter.value < now) {
    throw new SigningError(
      'SIGN_CERT_NOT_VALID',
      'Pass signing certificate is not currently valid',
    );
  }
  if (intermediate.notBefore.value > now || intermediate.notAfter.value < now)
    throw new SigningError('SIGN_INTERMEDIATE_EXPIRED', 'Incorrect or expired WWDR intermediate');
  if (!signer.issuer.isEqual(intermediate.subject))
    throw new SigningError('SIGN_INTERMEDIATE_INVALID', 'Incorrect or expired WWDR intermediate');
  const expected = options.expectedIdentity;
  if (
    expected &&
    (subjectValue(signer, UID_OID) !== expected.passTypeIdentifier ||
      subjectValue(signer, OU_OID) !== expected.teamIdentifier)
  ) {
    throw new SigningError(
      'SIGN_IDENTITY_MISMATCH',
      'Pass identity does not match signing certificate',
    );
  }
  if (!(await chainIsValid(material, signer, intermediate, webCrypto())))
    throw new SigningError('SIGN_CHAIN_INVALID', 'Invalid certificate chain');
  return { signer, intermediate };
}

/** Detached CMS signature (SHA-256 digest, signingTime, signer + WWDR chain) over manifest.json. */
export async function signManifest(
  manifestBytes: Uint8Array,
  material: SigningMaterial,
  options: {
    now?: Date;
    expectedIdentity?: { passTypeIdentifier: string; teamIdentifier: string };
  } = {},
): Promise<Uint8Array> {
  const now = options.now ?? new Date();
  const { signer, intermediate } = await assertCanSign(material, { ...options, now });
  const engine = webCrypto();

  const data = manifestBytes.buffer.slice(
    manifestBytes.byteOffset,
    manifestBytes.byteOffset + manifestBytes.byteLength,
  ) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', data);
  const cms = new pki.SignedData({
    version: 1,
    encapContentInfo: new pki.EncapsulatedContentInfo({ eContentType: DATA_OID }),
    certificates: [signer, intermediate],
    signerInfos: [
      new pki.SignerInfo({
        version: 1,
        sid: new pki.IssuerAndSerialNumber({
          issuer: signer.issuer,
          serialNumber: signer.serialNumber,
        }),
        signedAttrs: new pki.SignedAndUnsignedAttributes({
          type: 0,
          attributes: [
            new pki.Attribute({
              type: '1.2.840.113549.1.9.3',
              values: [new asn1.ObjectIdentifier({ value: DATA_OID })],
            }),
            new pki.Attribute({
              type: '1.2.840.113549.1.9.5',
              values: [new asn1.UTCTime({ valueDate: now })],
            }),
            new pki.Attribute({
              type: '1.2.840.113549.1.9.4',
              values: [new asn1.OctetString({ valueHex: digest })],
            }),
          ],
        }),
      }),
    ],
  });
  await cms.sign(await importSigningKey(material), 0, 'SHA-256', data, engine);
  const reparsed = new pki.SignedData({
    schema: asn1.fromBER(cms.toSchema(true).toBER(false)).result,
  });
  // Catches a certificate paired with the wrong key before an unusable pass is distributed.
  if (!(await reparsed.verify({ signer: 0, data, checkChain: false }, engine))) {
    throw new Error('Signing key does not match certificate');
  }
  return new Uint8Array(
    new pki.ContentInfo({ contentType: SIGNED_DATA_OID, content: reparsed.toSchema(true) })
      .toSchema()
      .toBER(false),
  );
}

const SAFE_NAME = /^(?:[A-Za-z0-9_-]+\.lproj\/)?[A-Za-z0-9_@.-]+\.(?:png|strings|json)$/;
const RESERVED = new Set(['pass.json', 'manifest.json', 'signature']);
const SHA1_HEX = /^[0-9a-f]{40}$/;

export interface SignPassOptions {
  now?: Date;
  /** name -> SHA-1 hex recorded at upload; skips hashing those assets. */
  precomputedSha1?: Record<string, string>;
  /** name -> CRC-32 recorded at upload; carried through to the packager. */
  precomputedCrc32?: Record<string, number>;
}

/**
 * Produces every file of a signed .pkpass. `pass` must already be validated (see validatePass).
 * Precomputed hashes are trusted: they must come from the stored asset, not from a request.
 */
export async function signPass(
  pass: Record<string, unknown>,
  assets: Record<string, Uint8Array>,
  material: SigningMaterial,
  options: SignPassOptions = {},
): Promise<SignedPass> {
  const files: Record<string, Uint8Array> = {};
  const lower = new Set<string>();
  for (const [name, bytes] of Object.entries(assets)) {
    if (!SAFE_NAME.test(name) || name.includes('..') || RESERVED.has(name))
      throw new Error(`Unsafe asset path: ${name}`);
    if (lower.has(name.toLowerCase())) throw new Error(`Duplicate asset path: ${name}`);
    lower.add(name.toLowerCase());
    files[name] = bytes;
  }
  for (const [name, sha1] of Object.entries(options.precomputedSha1 ?? {}))
    if (!SHA1_HEX.test(sha1)) throw new Error(`Invalid precomputed SHA-1 for ${name}`);
  files['pass.json'] = encoder.encode(JSON.stringify(pass as Json));
  const { manifest, bytes } = await buildManifest(files, options.precomputedSha1);
  const passTypeIdentifier =
    typeof pass.passTypeIdentifier === 'string' ? pass.passTypeIdentifier : '';
  const teamIdentifier = typeof pass.teamIdentifier === 'string' ? pass.teamIdentifier : '';
  const signature = await signManifest(bytes, material, {
    now: options.now,
    expectedIdentity: { passTypeIdentifier, teamIdentifier },
  });
  files['manifest.json'] = bytes;
  files.signature = signature;
  const crc32: Record<string, number> = {};
  for (const [name, value] of Object.entries(options.precomputedCrc32 ?? {}))
    if (name in assets && Number.isInteger(value) && value >= 0 && value <= 0xffffffff)
      crc32[name] = value;
  return { files, manifest, ...(Object.keys(crc32).length ? { crc32 } : {}) };
}
