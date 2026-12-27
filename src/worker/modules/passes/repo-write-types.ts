import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ConnectionMode } from '../../../shared/contracts/connections.ts';
import type { SealRow } from '../../platform/capability-token.ts';
import type { QuadPlan } from '../quad-codes/repo.ts';
import type { JoinKeys, PassIssuanceExecution } from './create-types.ts';
import type { IssuedProfilePolicy } from './profile-policies.ts';
import type { FieldSources } from './repo-map.ts';
import type { PassReleaseSnapshot } from './repo-release.ts';
import type { RetainedIssuanceClaim } from './repo-write-retained.ts';
import type { ScanCodeSeal } from './scan-code-seal.ts';

export interface NewPassRow {
  id: string;
  orgId: string;
  identityId: string;
  brandId?: string | null;
  serial: string;
  templateId: string;
  templateVersion: string;
  profilePolicies?: IssuedProfilePolicy[];
  /** Approved release snapshot used to build the pass. */
  release: PassReleaseSnapshot;
  /** The `auth_token` column value: the lookup MAC. */
  authToken: string;
  authSeal: SealRow;
  /** The token column value: the lookup MAC. */
  downloadToken: string;
  tokenSeal: SealRow;
  webServiceUrl: string;
  credentialKeysetCommitment: string;
  credentialRefs: string[];
  personalization: Personalization;
  fieldSources: FieldSources;
  displayTitle: string | null;
  displaySubtitle: string | null;
  externalId: string | null;
  /** The template's rule: the create grant refuses a second pass with this externalId. */
  uniqueExternalId?: boolean;
  holderEmail: string | null;
  connectionId: string | null;
  connectionGeneration: number | null;
  expectedConnectionMode?: ConnectionMode;
  /** Present only for issuance reserved by a started retained webhook item. */
  reservedPassId?: string;
  retainedClaim?: RetainedIssuanceClaim;
  externalRef: string | null;
  /** Distinguishes a captured connection run from manual or trusted system issuance. */
  source: 'manual' | 'connection' | 'kiosk';
  objectKey: string;
  objectSha256: string;
  objectSize: number;
  contentHash: string;
  now: number;
  createdBy: string | null;
  /** The stored form (`StoredPassJson`), serialized. */
  passJson: string;
  actorType: string | null;
  actorId: string | null;
  requestId?: string | null;
  /** Persist a recoverable issuance-email intent in the creation transaction. */
  sendEmail?: boolean;
  mode: Mode;
  /** Not counted as an issue: skips the monthly cap and the issue pause. */
  replacement?: boolean;
  /** The `passes.scan_code` value: the code's digest. */
  scanCode: string;
  /** The sealed copy of the code, written with the row. Every minting path supplies it. */
  scanCodeSeal: ScanCodeSeal;
  /** The row of the pass's QuadCode, planned before the grant; written with the pass. */
  quad?: QuadPlan;
  /** The row of a guest pass's code, planned before the grant; written with the pass. */
  guest?: QuadPlan;
  barcodeHash: string | null;
  lookupHash: string | null;
  execution: PassIssuanceExecution;
  joinKeys?: JoinKeys;
}
