import {
  type RecordCatalog,
  RecordSnapshotSchema,
  type RecordTrust,
} from '../../../shared/contracts/credential-offline.ts';
import type {
  CredentialDownload,
  CredentialManifest,
} from '../../../shared/contracts/credential-roster.ts';
import {
  catalogInput,
  dictionaryDigest,
  snapshotInput,
  trustDigest,
} from '../../../shared/credential-offline.ts';
import { credentialPages, rosterMessage } from '../../../shared/credential-roster.ts';
import { ECDH_TAG } from '../../../shared/credential-tag-seal.ts';
import {
  bytesToHex,
  encodeRecordBody,
  hexToBytes,
  issuedFromMs,
  recordToBase64Url,
} from '../../../shared/tag-record.ts';
import { P256, recordId, recordSignedInput, subjectKey } from '../../../shared/tag-record-sign.ts';
import type { ScanInput } from '../input/types.ts';
import type { ReaderScope } from './credential-cache.ts';

const keyPair = async (seal = false) => {
  const keys = seal
    ? await crypto.subtle.generateKey(ECDH_TAG, false, ['deriveBits'])
    : await crypto.subtle.generateKey(P256, false, ['sign', 'verify']);
  if (!('publicKey' in keys)) throw new Error('Need a key pair.');
  const raw = await crypto.subtle.exportKey('raw', keys.publicKey);
  if (!('byteLength' in raw) || raw.byteLength !== 65) throw new Error('Need a public point.');
  return {
    point: recordToBase64Url(new Uint8Array(raw)),
    sign: async (msg: Uint8Array) =>
      bytesToHex(
        new Uint8Array(
          await crypto.subtle.sign(
            { name: 'ECDSA', hash: 'SHA-256' },
            keys.privateKey,
            msg as BufferSource,
          ),
        ),
      ),
    privateKey: keys.privateKey,
  };
};

export async function credentialFixture(
  options: {
    duplicate?: boolean;
    risk?: 'staffed' | 'repeatable';
    roster?: boolean;
    standalone?: boolean;
    deny?: boolean;
    unknownCatalog?: boolean;
    shortKey?: boolean;
    shortEntry?: boolean;
    shortProduct?: boolean;
    shortLoan?: boolean;
    mixed?: boolean;
    sun?: boolean;
    generation?: number;
  } = {},
) {
  const now = 1_800_000_000_000;
  const [issuer, catalogSigner, snapshotSigner, reader, signer] = await Promise.all([
    keyPair(),
    keyPair(),
    keyPair(),
    keyPair(true),
    keyPair(),
  ]);
  const device: ReaderScope = {
    scannerId: 'desk',
    sessionId: 'session',
    orgId: '019b76da-a800-7001-8000-000000000001',
    scopeKey: 'session:1',
  };
  const scope = {
    orgId: device.orgId,
    mode: 'test',
    profile: options.sun ? 'sun' : 'basic',
    epoch: 1,
    audience: 'session',
  } as const;
  const valid = { validFrom: now - 10_000, validUntil: now + 4_000_000 };
  const trust: RecordTrust = {
    scope,
    keys: [issuer, catalogSigner, snapshotSigner].map((k, i) => ({
      kid: i,
      publicKey: k.point,
      purpose: i === 0 ? 'record' : i === 1 ? 'catalog' : 'snapshot',
      ...valid,
      ...(options.shortKey && i === 0 ? { validUntil: now + 1000 } : {}),
      retireAfter: valid.validUntil,
    })),
  };
  const uid = '0423456789abcd';
  const handle = '0000000000000001';
  const body = encodeRecordBody({
    alg: 1,
    kid: 0,
    issued: issuedFromMs(options.shortEntry ? now - 3_540_000 : now),
    ttlHours: options.shortEntry ? 2 : 1,
    serial: 1,
    handle,
    entries: [
      {
        catalog: options.unknownCatalog ? 2 : 1,
        product: 7,
        unit: 42,
        startHours: 0,
        durationHours: 1,
      },
      ...(options.mixed
        ? [{ catalog: 1, product: 8, unit: 43, startHours: 0, durationHours: 1 }]
        : []),
    ],
  });
  const target = { orgId: scope.orgId, mode: 'test', uid, tech: options.sun ? 2 : 1 } as const;
  const signature = hexToBytes(await issuer.sign(recordSignedInput(target, body)));
  const id = await recordId(target, body);
  const bytes = recordToBase64Url(new Uint8Array([...body, ...signature]));
  const catalog: RecordCatalog = {
    scope,
    ...valid,
    version: 1,
    products: [
      {
        product: 7,
        resource: 'rink',
        purpose: 'admission',
        action: 'check-in',
        rosterRequired: options.roster ?? !options.standalone,
        ...(options.standalone || options.mixed ? { exposureCap: 2 } : {}),
        risk: options.risk ?? 'repeatable',
        minimumProof: 'record',
        ...valid,
        ...(options.shortProduct ? { validUntil: now + 1000 } : {}),
      },
      ...(options.mixed
        ? [
            {
              product: 8,
              resource: 'other',
              purpose: 'admission' as const,
              action: 'check-in',
              rosterRequired: true,
              risk: 'repeatable' as const,
              minimumProof: 'record' as const,
              ...valid,
            },
          ]
        : []),
    ],
  };
  const catalogs = [
    { catalog, kid: 1, signature: await catalogSigner.sign(catalogInput(catalog, 1)) },
  ];
  const denials = options.deny ? [{ ordinal: 1, subjectDigest: id, effectiveAt: now }] : [];
  const header = {
    ...trust,
    issuedAt: now,
    expiresAt: now + 3_600_000,
    kid: 2,
    catalogs,
    denialWatermark: denials.length,
    denials,
    trustDigest: await trustDigest(trust),
    dictionaryDigest: await dictionaryDigest(catalogs),
    subjectsDigest: '0'.repeat(64),
  };
  const snapshot = RecordSnapshotSchema.parse({
    ...header,
    signature: await snapshotSigner.sign(snapshotInput(header)),
  });
  const candidates = Array.from({ length: 9 }, (_, i) => ({
    h: (i + 1).toString(16).padStart(32, '0'),
    t: options.duplicate && i === 7 ? 8 : i,
  }));
  const parts = await credentialPages([
    {
      k: await subjectKey(handle),
      permit: 'c'.repeat(32),
      r: id,
      generation: 2,
      until: now + (options.shortLoan ? 1000 : 600_000),
      p: candidates,
    },
  ]);
  if (!parts) throw new Error('Missing pages.');
  const manifest: CredentialManifest = {
    scope,
    scannerId: device.scannerId,
    generation: options.generation ?? 2,
    scopeKey: 'epoch:2',
    version: 1,
    purpose: 'admission',
    signer: 6,
    seal: { use: 'seal', kid: 7, x: reader.point, alg: 1 },
    resources: Array.from({ length: 9 }, (_, i) => (i === 8 ? 'rink' : `tpl-${i}`)),
    issuedAt: now,
    expiresAt: now + 600_000,
    count: options.standalone ? 0 : 1,
    ...(options.standalone
      ? {
          standalone: true as const,
          standalonePermit: 'b'.repeat(32),
          standaloneDay: new Date(now).toISOString().slice(0, 10),
        }
      : {}),
    pageDigests: options.standalone ? [] : parts.pageDigests,
    policyDigest: bytesToHex(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(snapshot))),
      ),
    ),
  };
  const download: CredentialDownload = {
    anchor: { trust, signingKey: { use: 'sign', kid: 6, alg: 1, x: signer.point } },
    roster: {
      manifest,
      snapshot,
      pages: options.standalone ? [] : parts.pages,
      signature: await signer.sign(rosterMessage(manifest)),
    },
  };
  const stamp = {
    asOf: now,
    validUntil: now + 800_000,
    scopeKey: device.scopeKey,
    fullAt: now,
    sig: 'roster-window',
  };
  const input: ScanInput = {
    method: 'nfc',
    id: '019b76da-a800-7001-8000-000000000004',
    at: now,
    sig: 't:test',
    tag: {
      ...(options.sun
        ? { tech: 'isodep' as const, type: 'type4' as const, chip: 'NTAG 424 DNA' }
        : { tech: 'a' as const, type: 'type2' as const }),
      source: 'native',
      uid,
      record: { location: options.sun ? 'e105' : 'type2', state: 'present', bytes },
      ndef: { type: 'U', value: 'https://passbook.mobile/t/AAAAAAAAAAAAAAAAAAAAAA' },
    },
  };
  return { now, device, download, stamp, input };
}
