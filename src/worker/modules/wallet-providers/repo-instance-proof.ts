import { hasCredentialSql } from './account-presence.ts';
import { approvalStandsSql } from './projection-system-authority.ts';
import { routedAccountSql } from './repo-brand-route.ts';
import { projectionReleaseBindingPredicateSql } from './repo-projection.ts';

/** The revision the Worker pins (`REVISION_EXPR`): an enrolment-only row keeps it in `enrolment_revision`. */
function accountRevisionSql(row: string): string {
  return `CASE WHEN ${row}.credential_id IS NULL THEN ${row}.enrolment_revision ELSE ${row}.revision END`;
}

/**
 * D2: on the send path (`byEpoch`) an operation that recorded an account epoch follows the epoch, so a same-identity
 * rotation (which moves the revision only) does not stale it; inbound callbacks and offers keep the revision (PE5c).
 */
function accountPin(
  byEpoch: boolean,
  op: string,
  row: string,
  revision: string,
  opRevision: string,
  epoch: string,
): string {
  if (!byEpoch) return `${revision} = ${op}.${opRevision}`;
  return `((${op}.account_epoch IS NULL AND ${revision} = ${op}.${opRevision})
    OR (${op}.account_epoch IS NOT NULL AND ${row}.${epoch} IS ${op}.account_epoch))`;
}

function alias(value: string): string {
  if (!/^[a-z][a-z0-9_]*$/i.test(value)) throw new Error('Invalid trusted SQL alias');
  return value;
}

/**
 * R9: a stored, issued instance keeps its account's superseded release; a new or ready one keeps the release of
 * its routed account (`routedAccountSql`), NULL (the head only) in an org without brand enrolments.
 */
export function heldInstanceAccountSql(instanceAlias: string): string {
  const i = alias(instanceAlias);
  return `SELECT COALESCE((SELECT held.account_id FROM wallet_provider_instances held
    WHERE held.id = ${i}.id AND held.lifecycle IN ('active', 'revoking', 'revoked')
      AND held.retirement_requested_at IS NULL),
    (${routedAccountSql(`${i}.pass_id`, `${i}.org_id`, `${i}.mode`, `${i}.provider`)}))`;
}

/**
 * The aliases and nowSql are trusted SQL expressions. A revoke-only proof omits the
 * impossible upsert branch while retaining the common and complete revoke fences.
 */
export function walletInstanceProofSql(
  instanceAlias: string,
  operationAlias: string,
  nowSql: string,
  allowRestore = false,
  requiredKind?: 'revoke',
  byEpoch = false,
): string {
  const i = alias(instanceAlias);
  const op = alias(operationAlias);
  const projection =
    requiredKind === 'revoke'
      ? ''
      : projectionReleaseBindingPredicateSql({
          releaseIdSql: `${op}.projection_release_id`,
          orgIdSql: `${i}.org_id`,
          modeSql: `${i}.mode`,
          providerSql: `${i}.provider`,
          templateIdSql: 'p.template_id',
          versionSql: 'p.template_version',
          sourceReleaseIdSql: 'p.release_id',
          nowSql,
          credentialKeysetCommitmentSql: `${op}.credential_keyset_commitment`,
          instanceAccountSql: 'p.instance_account_id',
        });
  // The generation-fence view retains the settled retirement, keyset and tombstone checks.
  // Separate the correlated proofs to bound D1 depth within the caller's statement snapshot.
  // The instance's account (it reads only `i`) is a pass_scope column: inside the projection fence it would sit
  // under four more nested expressions, past D1's expression-depth limit in the callback binding.
  return `(${op}.credential_keyset_commitment = ${i}.credential_keyset_commitment
    AND EXISTS (WITH pass_scope AS (
      SELECT p.id, p.template_id, p.template_version, p.release_id, p.credential_generation,
        p.status, p.deleted_at, p.removed_at, p.test_data_quarantined,
        owner.status AS owner_status, owner.branding AS owner_branding${
          requiredKind === 'revoke'
            ? ''
            : `,
        NOT EXISTS (SELECT 1 FROM previous_retirement WHERE NOT settled) AS previous_settled,
        (${heldInstanceAccountSql(i)}) AS instance_account_id`
        }
      FROM passes p
      JOIN orgs owner ON owner.id = p.org_id
      JOIN wallet_provider_accounts account ON account.id = ${i}.account_id
        AND account.org_id = ${i}.org_id AND account.mode = ${i}.mode AND account.provider = ${i}.provider
        AND ${accountPin(byEpoch, op, 'account', accountRevisionSql('account'), 'account_revision', 'authority_epoch')}
        AND ${hasCredentialSql('account')}
        AND account.revoked_at IS NULL
      WHERE ((p.id = ${i}.pass_id AND p.org_id = ${i}.org_id AND p.mode = ${i}.mode)
        AND (p.version = ${op}.pass_version AND p.revision = ${op}.pass_revision
          AND p.lifecycle_generation = ${op}.lifecycle_generation AND p.release_id IS ${op}.issuing_release_id
          AND p.credential_generation = ${op}.pass_credential_generation))
    )${
      requiredKind === 'revoke'
        ? ''
        : `,
    previous_retirement AS (
      SELECT EXISTS (WITH completed_retirement AS (
        SELECT id FROM wallet_provider_retirement_complete WHERE id = previous.id
      ) SELECT 1 FROM completed_retirement) AS settled
      FROM wallet_provider_instances previous
      WHERE previous.pass_id = ${i}.pass_id AND previous.credential_generation < ${i}.credential_generation
    )`
    },
    instance_check AS MATERIALIZED (
      SELECT 1 FROM pass_scope p
      WHERE (${
        requiredKind === 'revoke'
          ? ''
          : `((((${op}.kind = 'upsert' AND ${i}.retirement_requested_at IS NULL
            AND ${i}.credential_generation = p.credential_generation)
          AND (NOT EXISTS (SELECT 1 FROM pass_credential_transfers transfer
            WHERE transfer.pass_id = p.id AND transfer.state = 'pending')
            AND p.previous_settled
            AND ${i}.lifecycle ${allowRestore ? "IN ('active', 'revoking', 'revoked')" : "= 'active'"}))
          AND ((p.owner_status = 'active' AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
            AND p.test_data_quarantined = 0) AND ${projection}))
          AND ((COALESCE(json_type(p.owner_branding, '$.icon'), 'null') = 'null'
              AND COALESCE(json_type(p.owner_branding, '$.logo'), 'null') = 'null')
            AND (NOT EXISTS (SELECT 1 FROM pass_assets asset WHERE asset.pass_id = p.id)
              AND NOT EXISTS (SELECT 1 FROM member_photos photo
                WHERE photo.pass_id = p.id AND photo.include_in_pass = 1))
            AND EXISTS (SELECT 1 FROM template_releases exact_projection
              JOIN template_candidates exact_candidate ON exact_candidate.id = exact_projection.candidate_id
              WHERE (exact_projection.id = ${op}.projection_release_id
                AND exact_projection.adapter_revision = ${op}.adapter_revision
                AND exact_projection.audience_policy_revision = ${op}.policy_revision)
                AND ((exact_candidate.provider_account_id = ${i}.account_id
                  AND ${accountPin(byEpoch, op, 'exact_candidate', 'exact_candidate.provider_account_revision', 'account_revision', 'provider_account_epoch')})
                  AND EXISTS (SELECT 1 FROM template_releases original_identity
                    JOIN template_candidates initial_candidate ON initial_candidate.id = original_identity.candidate_id
                    JOIN template_approvals initial_approval ON initial_approval.id = original_identity.approval_id
                      AND initial_approval.candidate_id = initial_candidate.id
                    WHERE (original_identity.id = ${i}.identity_projection_release_id
                      AND original_identity.org_id = ${i}.org_id AND original_identity.mode = ${i}.mode
                      AND original_identity.provider = ${i}.provider)
                      AND (initial_candidate.provider_account_id = ${i}.account_id
                        AND original_identity.credential_keyset_commitment = ${op}.credential_keyset_commitment
                        AND initial_candidate.credential_keyset_commitment = ${op}.credential_keyset_commitment
                        AND initial_approval.credential_keyset_commitment = ${op}.credential_keyset_commitment
                        AND initial_candidate.provider_identity_hash = exact_candidate.provider_identity_hash)))))) OR `
      }((${op}.kind = 'revoke' AND ${i}.lifecycle IN ('active', 'revoking')
          AND ${i}.credential_generation <= p.credential_generation
          AND ${op}.projection_release_id = ${i}.identity_projection_release_id)
        AND EXISTS (SELECT 1 FROM template_releases original
          JOIN template_candidates candidate ON candidate.id = original.candidate_id
          JOIN template_approvals approval ON approval.id = original.approval_id
            AND approval.candidate_id = candidate.id
          WHERE ((original.id = ${i}.identity_projection_release_id
            AND original.org_id = ${i}.org_id AND original.mode = ${i}.mode
            AND original.provider = ${i}.provider AND original.template_id = p.template_id
            AND original.source = 'approved')
            AND (candidate.provider_account_id = ${i}.account_id
              AND original.candidate_hash = candidate.candidate_hash
              AND approval.candidate_hash = candidate.candidate_hash
              AND original.credential_keyset_commitment = ${op}.credential_keyset_commitment
              AND candidate.credential_keyset_commitment = ${op}.credential_keyset_commitment
              AND approval.credential_keyset_commitment = ${op}.credential_keyset_commitment))
            AND ((${i}.provider != 'samsung' OR json_extract(candidate.projection_json, '$.schema') = 2)
              AND (${approvalStandsSql('approval', 'candidate')}
                AND original.adapter_revision = ${op}.adapter_revision
                AND original.audience_policy_revision = ${op}.policy_revision)))))
    )
    SELECT 1 FROM instance_check))`;
}

/** Requires the exact latest desired operation as well as every live authority fence. */
export function walletInstanceOperationCurrentSql(
  instanceAlias: string,
  operationAlias: string,
  nowSql: string,
  requiredKind?: 'revoke',
  byEpoch = false,
): string {
  const i = alias(instanceAlias);
  const op = alias(operationAlias);
  return `((${op}.instance_id = ${i}.id AND ${op}.id = ${i}.desired_operation_id
    AND ${op}.version = ${i}.desired_version) AND ${walletInstanceProofSql(i, op, nowSql, false, requiredKind, byEpoch)})`;
}
