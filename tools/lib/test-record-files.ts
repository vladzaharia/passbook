import {
  CredentialOfflineScopeSchema,
  RecordCatalogSchema,
  type RecordPublicKey,
  type RecordSnapshot,
  type RecordTrustProposal,
  RecordTrustProposalSchema,
  RecordTrustSchema,
} from '../../src/shared/contracts/credential-offline.ts';
import {
  type RecordAssignment,
  RecordAssignmentSchema,
} from '../../src/shared/contracts/record-assignments.ts';
import {
  type RecordIssueRequest,
  RecordIssueRequestSchema,
} from '../../src/shared/contracts/record-issue.ts';
import {
  catalogInput,
  dictionaryDigest,
  snapshotInput,
  trustDigest,
  verifyRecordSnapshot,
} from '../../src/shared/credential-offline.ts';
import {
  type RecordSubject,
  RecordSubjectsSchema,
  subjectsDigest,
} from '../../src/shared/credential-offline-subjects.ts';
import {
  bytesToHex,
  issuedFromMs,
  recordExpiresMs,
  recordToBase64Url,
} from '../../src/shared/tag-record.ts';
import { LINK_RECORD_BYTES } from '../../src/shared/tag-record-fit.ts';
import { canonicalRecordUid } from '../../src/shared/tag-record-sign.ts';

const hour = 3_600_000;
const purposes = ['record', 'catalog', 'snapshot'] as const;
const firstKid = (epoch: number) => (epoch - 1) * purposes.length;
// Use the issuer’s layout limits, which are smaller than the full user memory on NTAG215 and NTAG216.
const availableBytes = { ntag213: 144, ntag215: 496, ntag216: 872 };

async function generateKey(purpose: RecordPublicKey['purpose'], kid: number, now: number) {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    purpose === 'record',
    ['sign', 'verify'],
  );
  if (!('publicKey' in pair)) throw new Error('Expected a P-256 key pair.');
  const point = await crypto.subtle.exportKey('raw', pair.publicKey);
  if (!(point instanceof ArrayBuffer)) throw new Error('Expected a P-256 public point.');
  const key = {
    purpose,
    kid,
    signerRef: crypto.randomUUID(),
    publicKey: recordToBase64Url(new Uint8Array(point)),
    validFrom: now,
    validUntil: now + 24 * hour,
    retireAfter: now + 48 * hour,
  };
  return { key, privateKey: pair.privateKey };
}

async function sign(key: CryptoKey, message: Uint8Array) {
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    message as BufferSource,
  );
  return bytesToHex(new Uint8Array(signature));
}

function publicTrust(proposal: RecordTrustProposal) {
  return RecordTrustSchema.parse({
    scope: proposal.scope,
    keys: proposal.keys.map(({ signerRef, ...key }) => key),
  });
}

async function checkedSnapshot(
  proposal: RecordTrustProposal,
  snapshot: RecordSnapshot,
  now: number,
) {
  const verified = await verifyRecordSnapshot(snapshot, publicTrust(proposal), now, 0);
  if (!verified) throw new Error('Invalid or expired Test record snapshot.');
  return verified;
}

export async function prepareRecordFiles(
  assignments: readonly RecordAssignment[],
  audience: string,
  epoch: number,
  now: number,
) {
  const rows = RecordAssignmentSchema.array().min(1).max(128).parse(assignments);
  const scope = CredentialOfflineScopeSchema.parse({
    orgId: rows[0]?.orgId,
    mode: 'test',
    audience,
    profile: 'basic',
    epoch,
  });
  if (rows.some((row) => row.orgId !== scope.orgId)) throw new Error('Expected one organization.');
  if (epoch > 85) throw new Error('No unused key IDs remain for this epoch.');
  issuedFromMs(now);

  const templates = [...new Set(rows.map((row) => row.templateId))].sort();
  const interval = { validFrom: now, validUntil: now + 24 * hour };
  const catalog = RecordCatalogSchema.parse({
    scope,
    version: epoch,
    ...interval,
    products: templates.map((resource, index) => ({
      product: index + 1,
      resource,
      purpose: 'admission',
      action: 'check-in',
      risk: 'repeatable',
      rosterRequired: true,
      minimumProof: 'record',
      ...interval,
    })),
  });
  rows.sort((a, b) => (a.bindingId < b.bindingId ? -1 : a.bindingId > b.bindingId ? 1 : 0));
  const subjects = RecordSubjectsSchema.parse(
    rows.map(({ orgId, passId, templateId, hint, ...subject }, index) => ({
      ...subject,
      units: [
        {
          catalog: catalog.version,
          product: templates.indexOf(templateId) + 1,
          unit: index + 1,
          startHours: 0,
          durationHours: 1,
        },
      ],
    })),
  );

  const kidBase = firstKid(epoch);
  const record = await generateKey('record', kidBase, now);
  const dictionary = await generateKey('catalog', kidBase + 1, now);
  const signer = await generateKey('snapshot', kidBase + 2, now);
  const trust = RecordTrustProposalSchema.parse({
    scope,
    keys: [record.key, dictionary.key, signer.key],
  });
  const anchor = publicTrust(trust);
  const kid = dictionary.key.kid;
  const catalogs = [
    { catalog, kid, signature: await sign(dictionary.privateKey, catalogInput(catalog, kid)) },
  ];
  const unsigned = {
    ...anchor,
    catalogs,
    kid: signer.key.kid,
    issuedAt: now,
    expiresAt: now + 8 * hour,
    trustDigest: await trustDigest(anchor),
    dictionaryDigest: await dictionaryDigest(catalogs),
    subjectsDigest: await subjectsDigest(scope, subjects),
    denials: [],
    denialWatermark: 0,
  };
  const signature = await sign(signer.privateKey, snapshotInput(unsigned));
  const snapshot = await checkedSnapshot(trust, { ...unsigned, signature }, now);
  return { trust, snapshot, subjects, recordKey: record.privateKey };
}

export async function prepareRecordJob(
  input: {
    trust: RecordTrustProposal;
    snapshot: RecordSnapshot;
    subjects: RecordSubject[];
    bindingId: string;
    jobId: string;
    uid: string;
    chip: 'ntag213' | 'ntag215' | 'ntag216';
  },
  now: number,
): Promise<RecordIssueRequest> {
  const trust = RecordTrustProposalSchema.parse(input.trust);
  const snapshot = await checkedSnapshot(trust, input.snapshot, now);
  const { scope, keys } = snapshot;
  const [signed] = snapshot.catalogs;
  const [record] = keys;
  const expiresAt = recordExpiresMs({ issued: issuedFromMs(now), ttlHours: 1 });
  if (
    scope.profile !== 'basic' ||
    keys.length !== purposes.length ||
    keys.some(
      (key, index) => key.purpose !== purposes[index] || key.kid !== firstKid(scope.epoch) + index,
    ) ||
    new Set(trust.keys.map((key) => key.signerRef)).size !== keys.length ||
    !record ||
    record.validFrom > now ||
    record.validUntil < expiresAt ||
    !signed ||
    snapshot.catalogs.length !== 1 ||
    signed.catalog.version !== scope.epoch ||
    snapshot.expiresAt < expiresAt ||
    snapshot.denialWatermark !== 0
  )
    throw new Error('Expected an active Basic Test issuance policy.');

  const { catalog } = signed;
  if (
    catalog.products.some(
      (product) =>
        !product.rosterRequired ||
        product.minimumProof !== 'record' ||
        product.purpose !== 'admission' ||
        product.action !== 'check-in' ||
        product.risk !== 'repeatable' ||
        product.validFrom > now ||
        product.validUntil < expiresAt,
    )
  )
    throw new Error('Expected rostered, repeatable admission products.');

  const { bindingId, jobId, chip } = input;
  const request = RecordIssueRequestSchema.parse({
    scope,
    jobId,
    bindingId,
    step: 1,
    kid: record.kid,
    uid: canonicalRecordUid(input.uid),
    layout: {
      chip,
      linkBytes: LINK_RECORD_BYTES,
      preservedBytes: chip === 'ntag213' ? 5 : 0,
      availableBytes: availableBytes[chip],
    },
    subjects: input.subjects,
  });
  if (snapshot.subjectsDigest !== (await subjectsDigest(scope, request.subjects)))
    throw new Error('The signed Test assignments changed.');
  for (const [index, subject] of request.subjects.entries()) {
    const [unit] = subject.units;
    if (
      !unit ||
      subject.units.length !== 1 ||
      unit.catalog !== catalog.version ||
      unit.unit !== index + 1 ||
      unit.startHours !== 0 ||
      unit.durationHours !== 1 ||
      !catalog.products.some((product) => product.product === unit.product)
    )
      throw new Error('Expected one active unit per Test assignment.');
  }
  return request;
}
