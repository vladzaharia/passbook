import type {
  CredentialOfflineScope,
  RecordTrustProposal,
} from '../../../shared/contracts/credential-offline.ts';
import { grant } from '../../platform/authority.ts';
import { type Check, rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';

export type Administrator = Extract<TenantPassWrite, { kind: 'session' }>;
export type Purpose =
  | 'propose_trust'
  | 'approve_trust'
  | 'compromise'
  | 'propose_catalog'
  | 'approve_catalog'
  | 'seal'
  | 'reserve'
  | 'sign'
  | 'revoke'
  | 'local_delegate'
  | 'local_return';
const grantTables: Record<Purpose, string> = {
  propose_trust: 'tag_record_trust',
  approve_trust: 'tag_record_trust',
  compromise: 'tag_record_trust',
  propose_catalog: 'tag_record_catalogs',
  approve_catalog: 'tag_record_catalogs',
  reserve: 'tag_record_issues',
  sign: 'tag_record_issues',
  revoke: 'tag_record_issues',
  local_delegate: 'nfc_sun_authorities',
  local_return: 'nfc_sun_authorities',
  seal: 'scan_tag_seal_keys',
};

export interface ApprovalRow {
  id: string;
  digest: string;
  author: string;
  author_membership: string;
  author_revision: number;
  approved_at: number | null;
  proposed_at: number;
}
export interface TrustRow extends ApprovalRow {
  epoch: number;
  proposal: string;
  compromised_at: number | null;
}

export const trustById = (db: D1Database, orgId: string, id: string) =>
  first<TrustRow>(
    db,
    "SELECT * FROM tag_record_trust WHERE id = ? AND org_id = ? AND mode = 'test'",
    [id, orgId],
  );

export const history = (db: D1Database, scope: CredentialOfflineScope) =>
  all<TrustRow>(
    db,
    `SELECT * FROM tag_record_trust WHERE org_id = ? AND mode = 'test' AND audience = ?
    AND profile = ? AND approved_at IS NOT NULL ORDER BY epoch DESC`,
    [scope.orgId, scope.audience, scope.profile],
  );

export function recordChecks(ctx: ServiceContext, admin: Administrator) {
  const now = ctx.clock.now();
  return [
    ...capabilityChecks(admin),
    rawCheck(
      'actor',
      `a.mode = 'test' AND EXISTS (
      SELECT 1 FROM sessions s WHERE s.id_hash = ? AND s.user_id = ? AND s.amr = 'oidc'
        AND s.auth_time >= ? AND s.auth_time <= ?)`,
      [admin.sessionId, admin.userId, now - STEP_UP_SECONDS * 1000, now],
    ),
  ];
}

export function recordGrant(
  ctx: ServiceContext,
  admin: Administrator,
  purpose: Purpose,
  checks: Check[],
) {
  return grant(ctx, {
    purpose: `org_mode.nfc.record.${purpose}`,
    principal: tenantPrincipal(admin),
    checks: [...recordChecks(ctx, admin), ...checks],
    codes: { lineage: 'RECORD_TRUST_CHANGED', stale: 'RECORD_TRUST_CHANGED' },
    tables:
      purpose === 'reserve'
        ? [grantTables[purpose], 'tag_record_exposures']
        : purpose === 'local_return'
          ? [grantTables[purpose], 'nfc_sun_authority_receipts']
          : [grantTables[purpose]],
  });
}

export const authorFields = (admin: Administrator, now: number) => [
  admin.userId,
  admin.membershipId,
  admin.orgAccessRevision,
  now,
];

export const approvalChecks = (
  table: 'tag_record_trust' | 'tag_record_catalogs',
  row: ApprovalRow,
) => [
  rowIs(table, row.id, { approved_at: null, digest: row.digest, author: row.author }),
  tenantCheck(
    'actor',
    `EXISTS (SELECT 1 FROM org_memberships m JOIN users u ON u.id = m.user_id
    WHERE m.id = ? AND m.user_id = ? AND m.org_id = {org}
    AND m.revoked_at IS NULL AND u.status = 'active')`,
    [row.author_membership, row.author],
  ),
];

export async function stageTrust(
  ctx: ServiceContext,
  admin: Administrator,
  id: string,
  proposal: RecordTrustProposal,
  digest: string,
) {
  const { audience, profile, epoch } = proposal.scope;
  const g = recordGrant(ctx, admin, 'propose_trust', [
    tenantCheck(
      'stale',
      `NOT EXISTS (SELECT 1 FROM tag_record_trust t
      WHERE t.org_id = {org} AND t.mode = {mode} AND audience = ? AND profile = ? AND epoch = ?)`,
      [audience, profile, epoch],
    ),
  ]);
  g.insertSelect(
    'tag_record_trust',
    [
      'id',
      'audience',
      'profile',
      'epoch',
      'digest',
      'proposal',
      'author',
      'author_membership',
      'author_revision',
      'proposed_at',
    ],
    [
      id,
      audience,
      profile,
      epoch,
      digest,
      JSON.stringify(proposal),
      ...authorFields(admin, ctx.clock.now()),
    ],
  );
  await g.commit();
}

export async function approveTrust(ctx: ServiceContext, admin: Administrator, row: TrustRow) {
  const g = recordGrant(ctx, admin, 'approve_trust', approvalChecks('tag_record_trust', row));
  g.update('tag_record_trust', {
    where: { id: row.id, digest: row.digest, approved_at: null },
    set: { approver: admin.userId, approved_at: ctx.clock.now() },
    require: 'one',
  });
  await g.commit();
}

export async function compromiseTrust(ctx: ServiceContext, admin: Administrator, row: TrustRow) {
  const g = recordGrant(ctx, admin, 'compromise', [
    rowIs('tag_record_trust', row.id, {
      digest: row.digest,
      approved_at: row.approved_at,
      compromised_at: null,
    }),
  ]);
  g.update('tag_record_trust', {
    where: { id: row.id, digest: row.digest, compromised_at: null },
    set: { compromised_at: ctx.clock.now() },
    require: 'one',
  });
  await g.commit();
}
