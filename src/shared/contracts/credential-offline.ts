import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const Byte = z.number().int().min(0).max(255);
const Revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Interval = { validFrom: TimestampSchema, validUntil: TimestampSchema };
const PublicPoint = z.string().regex(/^B[A-Za-z0-9_-]{85}[AEIMQUYcgkosw048]$/);
const Signature = z.string().regex(/^[0-9a-f]{128}$/);

export const CredentialOfflineScopeSchema = z.strictObject({
  orgId: IdSchema,
  mode: z.literal('test'),
  audience: IdSchema,
  profile: z.enum(['basic', 'sun']),
  epoch: Revision,
});
export type CredentialOfflineScope = z.infer<typeof CredentialOfflineScopeSchema>;

export const RecordPublicKeySchema = z.strictObject({
  purpose: z.enum(['record', 'catalog', 'snapshot']),
  kid: Byte,
  publicKey: PublicPoint,
  ...Interval,
  retireAfter: TimestampSchema,
});
export type RecordPublicKey = z.infer<typeof RecordPublicKeySchema>;

export const RecordProductSchema = z.strictObject({
  product: z.number().int().min(0).max(65535),
  resource: IdSchema,
  purpose: z.enum(['admission', 'eligibility']),
  action: IdSchema,
  rosterRequired: z.boolean(),
  /** Maximum simultaneous signed or potentially signed images, including abandoned attempts. */
  exposureCap: z.number().int().min(1).max(4096).optional(),
  risk: z.enum(['repeatable', 'staffed']),
  minimumProof: z.enum(['record', 'record-and-sun']),
  ...Interval,
});
export type RecordProduct = z.infer<typeof RecordProductSchema>;

export const RecordCatalogSchema = z.strictObject({
  scope: CredentialOfflineScopeSchema,
  version: Byte,
  ...Interval,
  products: z.array(RecordProductSchema).min(1).max(32),
});
export type RecordCatalog = z.infer<typeof RecordCatalogSchema>;

export const SignedRecordCatalogSchema = z.strictObject({
  catalog: RecordCatalogSchema,
  kid: Byte,
  signature: Signature,
});

export const RecordDenialSchema = z.strictObject({
  ordinal: Revision,
  subjectDigest: Digest,
  effectiveAt: TimestampSchema,
});

export const RecordSnapshotSchema = z.strictObject({
  scope: CredentialOfflineScopeSchema,
  issuedAt: TimestampSchema,
  expiresAt: TimestampSchema,
  trustDigest: Digest,
  dictionaryDigest: Digest,
  subjectsDigest: Digest,
  denialWatermark: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  denials: z.array(RecordDenialSchema).max(64),
  keys: z.array(RecordPublicKeySchema).min(3).max(16),
  catalogs: z.array(SignedRecordCatalogSchema).min(1).max(16),
  kid: Byte,
  signature: Signature,
});
export type RecordSnapshot = z.infer<typeof RecordSnapshotSchema>;

export const RecordTrustSchema = z.strictObject({
  scope: CredentialOfflineScopeSchema,
  keys: z.array(RecordPublicKeySchema).min(3).max(16),
});
export type RecordTrust = z.infer<typeof RecordTrustSchema>;
export const RecordTrustProposalSchema = z.strictObject({
  scope: CredentialOfflineScopeSchema,
  keys: z
    .array(RecordPublicKeySchema.extend({ signerRef: IdSchema }))
    .min(3)
    .max(16),
});
export type RecordTrustProposal = z.infer<typeof RecordTrustProposalSchema>;
export const RecordApprovalSchema = z.strictObject({ orgId: IdSchema, digest: Digest });
export const RecordRevisionSchema = z.strictObject({
  id: IdSchema,
  digest: Digest,
  state: z.enum(['pending', 'approved', 'compromised']),
});
