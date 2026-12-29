import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import {
  CredentialOfflineScopeSchema,
  RecordSnapshotSchema,
  RecordTrustSchema,
} from './credential-offline.ts';
import { RosterKeySchema, RosterSubjectSchema } from './tag-records.ts';

export const SUBJECT_PAGE_SIZE = 128;
export const SUBJECT_PAGE_LIMIT = 32;
export const SUBJECT_LIMIT = SUBJECT_PAGE_SIZE * SUBJECT_PAGE_LIMIT;
export const CANDIDATE_LIMIT = 16_384;
export const SUBJECT_TTL_MS = 15 * 60_000;

const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const Generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Permit = z.string().regex(/^[0-9a-f]{32}$/);
export const CredentialSubjectSchema = RosterSubjectSchema.extend({
  generation: Generation.min(1),
  permit: Permit,
});
export type CredentialSubject = z.infer<typeof CredentialSubjectSchema>;

const PageSchema = z.strictObject({
  index: z
    .number()
    .int()
    .min(0)
    .max(SUBJECT_PAGE_LIMIT - 1),
  subjects: z.array(CredentialSubjectSchema).min(1).max(SUBJECT_PAGE_SIZE),
});
export type CredentialPage = z.infer<typeof PageSchema>;

export const CredentialManifestSchema = z.strictObject({
  version: z.literal(1),
  scope: CredentialOfflineScopeSchema,
  purpose: z.literal('admission'),
  /** A standalone policy has no personal subject pages. */
  standalone: z.literal(true).optional(),
  standalonePermit: Permit.optional(),
  /** Pinned to the scanner's local day. Personal rosters bind the day in each pass marker. */
  standaloneDay: z.iso.date().optional(),
  scannerId: IdSchema,
  generation: Generation,
  scopeKey: z.string().min(1).max(180),
  resources: z.array(IdSchema).min(1).max(256),
  policyDigest: Digest,
  issuedAt: TimestampSchema,
  expiresAt: TimestampSchema,
  seal: RosterKeySchema.extend({ use: z.literal('seal') }),
  signer: z.number().int().min(0).max(255),
  pageDigests: z.array(Digest).max(SUBJECT_PAGE_LIMIT),
  count: z.number().int().min(0).max(SUBJECT_LIMIT),
});
export type CredentialManifest = z.infer<typeof CredentialManifestSchema>;

export const RosterAnchorSchema = z.strictObject({
  trust: RecordTrustSchema,
  signingKey: RosterKeySchema.extend({ use: z.literal('sign') }),
});
export type RosterAnchor = z.infer<typeof RosterAnchorSchema>;

export const CredentialRosterSchema = z.strictObject({
  manifest: CredentialManifestSchema,
  signature: z.string().regex(/^[0-9a-f]{128}$/),
  snapshot: RecordSnapshotSchema,
  pages: z.array(PageSchema).max(SUBJECT_PAGE_LIMIT),
});
export type CredentialRoster = z.infer<typeof CredentialRosterSchema>;

/** Accepted over the paired scanner channel only. Never install keys while reading a stored roster. */
export const CredentialDownloadSchema = z.strictObject({
  anchor: RosterAnchorSchema,
  roster: CredentialRosterSchema,
});
export type CredentialDownload = z.infer<typeof CredentialDownloadSchema>;
