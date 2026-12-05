import type { Mode } from '../../../shared/contracts/common.ts';
import { first } from '../../platform/db.ts';
import { candidateHash } from '../templates/release-content.ts';
import { effectiveReleaseIdSql } from '../templates/repo-release-heads.ts';
import { hasCredentialSql } from './account-presence.ts';
import {
  GOOGLE_PROJECTION_POLICY,
  type NativeProjection,
  type NativeProvider,
  SAMSUNG_PROJECTION_POLICY,
} from './projection-contract.ts';
import { approvalStandsSql } from './projection-system-authority.ts';
import { pinnedKeysetSql } from './repo-keyset-pin.ts';
import {
  getProjectionCandidate,
  projectionCandidateEnvelope,
  type TenantScope,
} from './repo-projection-store.ts';

/** Every argument is a trusted SQL expression, never untrusted request text. */
export interface ProjectionReleaseScopeSql {
  releaseIdSql: string;
  orgIdSql: string;
  modeSql: string;
  providerSql: string;
  templateIdSql: string;
  versionSql: string;
  sourceReleaseIdSql: string;
  /** Trusted SQL expression for the original credential-reference keyset commitment. */
  credentialKeysetCommitmentSql: string;
  /** Trusted SQL timestamp expression. Omission is rejected. */
  nowSql?: string;
  /**
   * R9: an instance on an older account keeps its account's release, which is no longer the head. Trusted SQL
   * naming that account; the candidate must be bound to it.
   */
  supersededAccountSql?: string;
  /**
   * R9 for an existing instance: trusted SQL naming its account, or NULL for a new one. The head stays accepted;
   * a non-head release is accepted only on that account, while the head is on another account and no newer
   * release of that account exists, as `getApprovedProjection` picks it.
   */
  instanceAccountSql?: string;
}

const HEAD_SQL = 'EXISTS (SELECT 1 FROM template_release_heads head WHERE head.release_id = pr.id)';

/**
 * R9's non-head branch, over release `pr` and candidate `pc`: the release is on `accountSql`, the head of its version
 * moved to another account, and that account has no newer release of the version. The projection fence and the
 * claim-time head fence (`walletOpHeadSql`) share it.
 */
export function ownAccountSupersededSql(accountSql: string): string {
  return `(pc.provider_account_id = (${accountSql})
    AND EXISTS (SELECT 1 FROM template_release_heads moved
      JOIN template_releases mr ON mr.id = moved.release_id
      JOIN template_candidates mc ON mc.id = mr.candidate_id
      WHERE moved.template_id = pr.template_id AND moved.org_scope = COALESCE(pr.org_id, '')
        AND moved.mode = pr.mode AND moved.provider = pr.provider AND mr.source = 'approved'
        AND mr.version = pr.version AND mc.provider_account_id != pc.provider_account_id)
    AND NOT EXISTS (SELECT 1 FROM template_releases newer
      JOIN template_candidates nc ON nc.id = newer.candidate_id
      WHERE newer.template_id = pr.template_id AND newer.org_id IS pr.org_id AND newer.mode = pr.mode
        AND newer.provider = pr.provider AND newer.generation > pr.generation
        AND newer.source = 'approved' AND newer.action IN ('release', 'rollback')
        AND newer.version = pr.version AND nc.provider_account_id = pc.provider_account_id))`;
}

function headOrOwnSupersededSql(accountSql: string): string {
  return `(${HEAD_SQL} OR ${ownAccountSupersededSql(accountSql)})`;
}

/**
 * AND of the terms as a balanced tree. SQLite parses `a AND b AND c` left-deep, one level per term;
 * pairing keeps a long fence far below the expression-depth limit. The result is the same conjunction.
 */
function balancedAnd(terms: readonly string[]): string {
  if (terms.length < 2) return terms[0] ?? '1';
  const mid = Math.ceil(terms.length / 2);
  return `(${balancedAnd(terms.slice(0, mid))} AND ${balancedAnd(terms.slice(mid))})`;
}

/** Atomic fence for a previously cryptographically verified projection release. */
export function projectionReleaseBindingPredicateSql(scope: ProjectionReleaseScopeSql): string {
  if (!scope.nowSql || !scope.credentialKeysetCommitmentSql)
    throw new Error('A trusted projection evidence clock and credential keyset are required.');
  // The caller's clock stays bound in this predicate: its statements pass the value in this position.
  const nowSql = scope.nowSql;
  const samsung = JSON.stringify(SAMSUNG_PROJECTION_POLICY.adapterCapabilities).replaceAll(
    "'",
    "''",
  );
  const google = JSON.stringify(GOOGLE_PROJECTION_POLICY.adapterCapabilities).replaceAll("'", "''");
  const source = effectiveReleaseIdSql({
    templateIdSql: 'pc.template_id',
    orgIdSql: 'pc.org_id',
    modeSql: 'pc.mode',
    providerSql: "'apple'",
  });
  // Separate SELECT cores keep the expanded Apple view and evidence checks below D1's
  // expression-depth limit, while intersecting only the same captured release.
  // Each core reads the captured release straight from its table: a CTE would be expanded again at every
  // reference, and each expansion allocates cursors that count against the statement's nesting limit.
  const captured = `pb.id = (${scope.releaseIdSql})`;
  return `EXISTS (SELECT pr.id FROM template_releases pr
    JOIN template_candidates pc ON pc.id = pr.candidate_id
    JOIN template_approvals pa ON pa.id = pr.approval_id AND pa.candidate_id = pc.id
    JOIN template_versions pv ON pv.template_id = pc.template_id AND pv.version = pc.version
    JOIN wallet_provider_accounts paccount ON paccount.id = pc.provider_account_id
      AND paccount.org_id = pc.org_id AND paccount.mode = pc.mode AND paccount.provider = pc.provider
      AND paccount.authority_epoch = pc.provider_account_epoch AND ${hasCredentialSql('paccount')}
      AND paccount.revoked_at IS NULL
    WHERE ${balancedAnd([
      `pr.id = (${scope.releaseIdSql})`,
      `pr.org_id = (${scope.orgIdSql})`,
      `pr.mode = (${scope.modeSql})`,
      `pr.provider = (${scope.providerSql})`,
      `pr.provider IN ('google', 'samsung')`,
      `pr.template_id = (${scope.templateIdSql})`,
      `pr.version = (${scope.versionSql})`,
      `pc.source_release_id = (${scope.sourceReleaseIdSql})`,
      `pr.source = 'approved'`,
      `pr.action IN ('release', 'rollback')`,
      'pc.template_id = pr.template_id',
      'pc.org_id = pr.org_id',
      'pc.mode = pr.mode',
      'pc.provider = pr.provider',
      'pc.version = pr.version',
      'pc.candidate_hash = pr.candidate_hash',
      'pa.candidate_hash = pc.candidate_hash',
      `pc.credential_keyset_commitment = (${scope.credentialKeysetCommitmentSql})`,
      'pr.credential_keyset_commitment = pc.credential_keyset_commitment',
      'pa.credential_keyset_commitment = pc.credential_keyset_commitment',
      'pc.content_hash = pr.content_hash',
      'pc.adapter_revision = pr.adapter_revision',
      'pc.adapter_capabilities = pr.adapter_capabilities',
      'pc.audience_policy_revision = pr.audience_policy_revision',
      'pv.created_by IS pc.version_author_id',
      approvalStandsSql('pa', 'pc'),
      'pr.created_by IS NOT NULL',
      'pc.projection_json IS NOT NULL',
      'json_valid(pc.projection_json)',
      "json_type(pc.projection_json) = 'object'",
      'length(pc.provider_identity_hash) = 64',
      scope.supersededAccountSql
        ? `pc.provider_account_id = (${scope.supersededAccountSql})`
        : scope.instanceAccountSql
          ? headOrOwnSupersededSql(scope.instanceAccountSql)
          : HEAD_SQL,
    ])}
  INTERSECT
  SELECT pb.id FROM template_releases pb
    JOIN template_candidates pc ON pc.id = pb.candidate_id
    JOIN template_provider_apple_sources ps ON ps.id = pc.source_release_id
    WHERE ${balancedAnd([
      captured,
      'ps.template_id = pc.template_id',
      'ps.mode = pc.mode',
      'ps.version = pc.version',
      'ps.generation = pc.source_release_generation',
      'ps.candidate_hash = pc.source_release_hash',
      'ps.content_hash = pc.content_hash',
      "(ps.org_id = pc.org_id OR (ps.org_id IS NULL AND ps.origin = 'baked' AND ps.template_org_id IS NULL))",
    ])}
  INTERSECT
  SELECT pb.id FROM template_releases pb
    JOIN template_candidates pc ON pc.id = pb.candidate_id
    WHERE ${captured} AND EXISTS (SELECT 1 FROM (${source}) projection_apple_head
      WHERE projection_apple_head.id = pc.source_release_id)
  INTERSECT
  SELECT pb.id FROM template_releases pb
    JOIN template_candidates pc ON pc.id = pb.candidate_id
    WHERE ${captured} AND ((pc.provider = 'google' AND json_extract(pc.projection_json, '$.schema') = 2
        AND pc.adapter_revision = ${GOOGLE_PROJECTION_POLICY.adapterRevision}
        AND pc.adapter_capabilities = '${google}'
        AND pc.audience_policy_revision = ${GOOGLE_PROJECTION_POLICY.audiencePolicyRevision})
      OR (pc.provider = 'samsung' AND json_extract(pc.projection_json, '$.schema') = 2
        AND pc.adapter_revision = ${SAMSUNG_PROJECTION_POLICY.adapterRevision}
        AND pc.adapter_capabilities = '${samsung}' AND pc.audience_policy_revision = ${SAMSUNG_PROJECTION_POLICY.audiencePolicyRevision}
        AND (${nowSql}) IS NOT NULL)))`;
}

/** Reads the effective scoped Apple head without accepting it as native approval. */
export async function effectiveAppleSourceId(
  db: D1Database,
  scope: { templateId: string; orgId: string; mode: Mode },
): Promise<string | null> {
  const sql = effectiveReleaseIdSql({
    templateIdSql: 'requested.template_id',
    orgIdSql: 'requested.org_id',
    modeSql: 'requested.mode',
    providerSql: "'apple'",
  });
  const row = await first<{ id: string | null }>(
    db,
    `SELECT (${sql}) AS id FROM (SELECT ? AS template_id, ? AS org_id, ? AS mode) requested`,
    [scope.templateId, scope.orgId, scope.mode],
  );
  return row?.id ?? null;
}

/** Repeat the provider/source/account fence after cryptographic content validation. */
export async function projectionReleaseBindingValid(
  db: D1Database,
  scope: {
    releaseId: string;
    orgId: string;
    mode: Mode;
    provider: NativeProvider;
    templateId: string;
    version: string;
    sourceReleaseId: string;
    now: number;
    /** R9: the instance's own account, when its release is no longer the head. */
    supersededAccountId?: string | null;
  },
): Promise<boolean> {
  const predicate = projectionReleaseBindingPredicateSql({
    ...(scope.supersededAccountId ? { supersededAccountSql: 'requested.account_id' } : {}),
    releaseIdSql: 'requested.release_id',
    orgIdSql: 'requested.org_id',
    modeSql: 'requested.mode',
    providerSql: 'requested.provider',
    templateIdSql: 'requested.template_id',
    versionSql: 'requested.version',
    sourceReleaseIdSql: 'requested.source_id',
    nowSql: 'requested.now_ms',
    credentialKeysetCommitmentSql: 'requested.credential_keyset_commitment',
  });
  const row = await first<{ ok: number }>(
    db,
    `SELECT 1 AS ok FROM
    (SELECT ? AS release_id, ? AS org_id, ? AS mode, ? AS provider, ? AS template_id, ? AS version,
      ? AS source_id, ? AS now_ms, ? AS account_id,
      ${pinnedKeysetSql} AS credential_keyset_commitment) requested
    WHERE ${predicate}`,
    [
      scope.releaseId,
      scope.orgId,
      scope.mode,
      scope.provider,
      scope.templateId,
      scope.version,
      scope.sourceReleaseId,
      scope.now,
      scope.supersededAccountId ?? null,
    ],
  );
  return row !== null;
}

export interface ProjectionRetirementMetadata {
  id: string;
  generation: number;
  orgId: string;
  mode: Mode;
  provider: NativeProvider;
  templateId: string;
  version: string;
  sourceReleaseId: string;
  accountId: string;
  accountRevision: number;
  accountEpoch: number | null;
  providerIdentityHash: string;
  adapterRevision: number;
  policyRevision: number;
  projection: NativeProjection;
}

/** Historical metadata only, never authority to issue or update a wallet object. */
export async function getProjectionRetirementMetadata(
  db: D1Database,
  scope: TenantScope,
  releaseId: string,
): Promise<ProjectionRetirementMetadata | null> {
  const row = await first<
    Omit<ProjectionRetirementMetadata, 'projection'> & {
      candidateId: string;
      candidateHash: string;
    }
  >(
    db,
    `SELECT r.id, r.generation, r.org_id AS orgId, r.mode, r.provider, r.template_id AS templateId,
      r.version, c.id AS candidateId, c.candidate_hash AS candidateHash,
      c.source_release_id AS sourceReleaseId, c.provider_account_id AS accountId,
      c.provider_account_revision AS accountRevision, c.provider_account_epoch AS accountEpoch,
      c.provider_identity_hash AS providerIdentityHash,
      c.adapter_revision AS adapterRevision, c.audience_policy_revision AS policyRevision
      FROM template_releases r JOIN template_candidates c ON c.id = r.candidate_id
        AND c.org_id = r.org_id AND c.mode = r.mode AND c.provider = r.provider
        AND c.template_id = r.template_id AND c.version = r.version AND c.content_hash = r.content_hash
        AND c.adapter_revision = r.adapter_revision AND c.adapter_capabilities = r.adapter_capabilities
        AND c.audience_policy_revision = r.audience_policy_revision
      JOIN template_approvals a ON a.id = r.approval_id AND a.candidate_id = c.id
      WHERE r.id = ? AND r.org_id = ? AND r.mode = ? AND r.source = 'approved' AND r.provider IN ('google','samsung')
        AND r.candidate_hash = c.candidate_hash AND a.candidate_hash = c.candidate_hash
        AND r.credential_keyset_commitment = ${pinnedKeysetSql} AND c.credential_keyset_commitment = r.credential_keyset_commitment
        AND a.credential_keyset_commitment = r.credential_keyset_commitment
        AND ${approvalStandsSql('a', 'c')}`,
    [releaseId, scope.orgId, scope.mode],
  );
  if (!row) return null;
  const candidate = await getProjectionCandidate(db, scope, row.candidateId);
  if (
    !candidate ||
    (await candidateHash(projectionCandidateEnvelope(candidate))) !== row.candidateHash
  )
    return null;
  const { candidateId: _candidateId, candidateHash: _candidateHash, ...metadata } = row;
  return { ...metadata, projection: candidate.projection };
}
