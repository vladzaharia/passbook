import {
  type CredentialOfflineScope,
  type RecordTrustProposal,
  RecordTrustProposalSchema,
  RecordTrustSchema,
} from '../../../shared/contracts/credential-offline.ts';
import { validRecordTrust } from '../../../shared/credential-offline.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import * as repo from './repo-record-trust.ts';

export const changed = () =>
  new ConflictError('The signing policy changed. Refresh it.', 'RECORD_TRUST_CHANGED');
export const invalid = () =>
  new ValidationError('Check the issuer policy and signatures.', [], 'RECORD_POLICY_INVALID');

export function requireAdministrator(admin: repo.Administrator, orgId: string) {
  if (
    admin.kind !== 'session' ||
    admin.mode !== 'test' ||
    admin.amr !== 'oidc' ||
    admin.orgId !== orgId ||
    admin.capability !== 'org:manage'
  )
    throw new ForbiddenError();
}

export function independent(admin: repo.Administrator, row: repo.ApprovalRow, digest: string) {
  if (row.author === admin.userId)
    throw new ForbiddenError('A different administrator must approve this.');
  if (
    row.digest !== digest ||
    row.approved_at !== null ||
    row.author_revision !== admin.orgAccessRevision
  )
    throw changed();
}

async function approved(ctx: ServiceContext, scope: CredentialOfflineScope) {
  const [row] = await repo.history(ctx.env.DB, scope);
  if (!row || row.compromised_at !== null || row.epoch !== scope.epoch) throw changed();
  const proposal = RecordTrustProposalSchema.parse(JSON.parse(row.proposal));
  const trust = RecordTrustSchema.parse({
    scope: proposal.scope,
    keys: proposal.keys.map(({ signerRef, ...key }) => key),
  });
  return { row, trust };
}

export const currentTrust = approved;

async function eligible(ctx: ServiceContext, proposal: RecordTrustProposal) {
  const now = ctx.clock.now();
  const keys = proposal.keys.map(({ signerRef, ...key }) => key);
  if (!(await validRecordTrust({ scope: proposal.scope, keys }))) throw invalid();
  if (
    new Set(proposal.keys.map((k) => k.signerRef)).size !== keys.length ||
    keys.some((key) => key.validUntil <= now)
  )
    throw invalid();
  const revisions = await repo.history(ctx.env.DB, proposal.scope);
  if ((revisions[0]?.epoch ?? 0) + 1 !== proposal.scope.epoch) throw changed();
  for (const row of revisions) {
    const old = RecordTrustProposalSchema.parse(JSON.parse(row.proposal));
    for (const key of proposal.keys) {
      if (
        old.keys.some(
          (p) =>
            p.kid === key.kid || p.signerRef === key.signerRef || p.publicKey === key.publicKey,
        )
      )
        throw invalid();
    }
  }
}

export async function proposeTrust(
  ctx: ServiceContext,
  admin: repo.Administrator,
  proposal: RecordTrustProposal,
) {
  requireAdministrator(admin, proposal.scope.orgId);
  await eligible(ctx, proposal);
  const id = ctx.ids.id();
  const digest = await sha256Hex(JSON.stringify(proposal));
  await repo.stageTrust(ctx, admin, id, proposal, digest);
  return { id, digest, state: 'pending' as const };
}

export async function approveTrust(
  ctx: ServiceContext,
  admin: repo.Administrator,
  id: string,
  digest: string,
) {
  requireAdministrator(admin, admin.orgId);
  const row = await repo.trustById(ctx.env.DB, admin.orgId, id);
  if (!row) throw new NotFoundError();
  independent(admin, row, digest);
  const proposal = RecordTrustProposalSchema.parse(JSON.parse(row.proposal));
  if ((await sha256Hex(JSON.stringify(proposal))) !== digest) throw changed();
  await eligible(ctx, proposal);
  await repo.approveTrust(ctx, admin, row);
  return { id, digest, state: 'approved' as const };
}

export async function compromiseTrust(
  ctx: ServiceContext,
  admin: repo.Administrator,
  id: string,
  digest: string,
) {
  requireAdministrator(admin, admin.orgId);
  const row = await repo.trustById(ctx.env.DB, admin.orgId, id);
  if (!row) throw new NotFoundError();
  if (row.digest !== digest || row.approved_at === null || row.compromised_at !== null)
    throw changed();
  await repo.compromiseTrust(ctx, admin, row);
  return { id, digest, state: 'compromised' as const };
}
