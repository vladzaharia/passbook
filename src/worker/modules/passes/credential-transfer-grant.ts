import { type Grant, grant, jobGrant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import type { Principal } from '../../platform/authority-principal.ts';
import type { DenialOptions } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from './http.ts';
import { loadOrgAccessRevision } from './repo-access-revision.ts';
import { capabilityChecks, tenantPrincipal } from './repo-authority.ts';
import type { CredentialTransferAuthority } from './repo-credential-transfer-read.ts';

export type TransferPhase = 'start' | 'finish';

/** `stale` and `lineage` are the caller's to retry or report; `release` has its own code. */
export const TRANSFER_CODES: NonNullable<DenialOptions['codes']> = {
  stale: 'PASS_CONFLICT',
  lineage: 'PASS_CONFLICT',
  config: 'PASS_CONFLICT',
  release: 'TEMPLATE_RELEASE_CONFLICT',
};

const START_TABLES = [
  'passes',
  'pass_credential_transfers',
  'pass_credential_tombstones',
  'pass_credential_transfer_payloads',
  'pass_issuance_deliveries',
  'pass_attach_blocks',
  'pass_personalizations',
  'registrations',
  'bundle_passes',
  'tag_bindings',
  'outbox',
  'pass_token_seals',
];
const FINISH_TABLES = [
  'passes',
  'pass_credential_transfers',
  'pass_credential_transfer_payloads',
  'pass_issuance_deliveries',
  'pass_events',
  'pass_assets',
  'member_photos',
  'pass_notes',
  'scan_identifies',
  'pass_transfer_asset_gc',
  'pass_transfer_asset_candidates',
  'pass_transfer_asset_uploads',
  'pass_auth_seals',
  'pass_scan_code_seals',
  'pass_quad_codes',
  'pass_rolling',
];

export const tenantOf = (a: CredentialTransferAuthority): TenantPassWrite | undefined =>
  a.kind === 'session' || a.kind === 'api_key'
    ? a
    : a.kind === 'tenant-holder' || a.kind === 'verified-attach'
      ? a.authority
      : undefined;

function tenantAllowed(a: TenantPassWrite): boolean {
  return a.kind === 'session'
    ? a.capability === 'passes:operate'
    : a.scope === 'passes:write' || a.scope === 'holders:write';
}

export interface TransferPassRef {
  id: string;
  orgId: string;
  mode: 'live' | 'test';
}

function jobOf(
  ctx: ServiceContext,
  pass: TransferPassRef,
  purpose: string,
  checks: Check[],
  tables: string[],
  orgAccessRevision: number | undefined,
): Grant {
  return jobGrant(ctx, {
    purpose,
    job: purpose.replace('org_mode.job.', ''),
    orgId: pass.orgId,
    mode: pass.mode,
    ...(orgAccessRevision === undefined ? {} : { orgAccessRevision }),
    target: pass.id,
    checks,
    codes: TRANSFER_CODES,
    tables,
  });
}

/**
 * The grant a credential transfer step runs under, chosen by who authorised it (authority-epochs.md 8.4):
 * a tenant session or key; the verified owner attaching, or the owner removing, on the holder principal;
 * and queued or connector work on a job grant (`jobGrant` refuses a request context). Returns null when the tenant authority is not allowed to
 * transfer, which the caller reports as a conflict. A step without authority (the sweep) is a job.
 */
export async function transferGrant(
  ctx: ServiceContext,
  authority: CredentialTransferAuthority | undefined,
  phase: TransferPhase,
  pass: TransferPassRef,
  checks: Check[],
  unlink = false,
): Promise<Grant | null> {
  const tables = phase === 'start' ? START_TABLES : FINISH_TABLES;
  const base = { target: pass.id, codes: TRANSFER_CODES, tables };
  const tenant = authority && tenantOf(authority);
  if (tenant) {
    if (!tenantAllowed(tenant)) return null;
    return grant(ctx, {
      ...base,
      purpose: `org_mode.pass.transfer_${phase}`,
      principal: tenantPrincipal(tenant),
      checks: [...capabilityChecks(tenant), ...checks],
    });
  }
  const holder = (purpose: string, principal: Principal) =>
    grant(ctx, { ...base, purpose, principal, checks });
  if (authority?.kind === 'verified-attach')
    return holder('org_mode.pass.holder_attach', {
      kind: 'holder',
      passId: pass.id,
      proof: { via: 'verified_email', userId: authority.userId },
    });
  if (authority?.kind === 'self-remove' || authority?.kind === 'self-rotate')
    return holder('org_mode.pass.holder_remove', {
      kind: 'holder',
      passId: pass.id,
      proof: {
        via: 'session',
        userId: authority.userId,
        sessionIdHash: authority.sessionId,
        ...(unlink ? { unlink: true as const } : {}),
      },
    });
  const purpose =
    phase === 'finish'
      ? 'org_mode.job.pass.transfer_finish'
      : authority?.kind === 'connection'
        ? 'org_mode.job.pass.connection_transfer'
        : 'org_mode.job.pass.holder_change';
  return jobOf(
    ctx,
    pass,
    purpose,
    checks,
    tables,
    await loadOrgAccessRevision(ctx.env.DB, pass.orgId),
  );
}

/** A refusal the step reports as "not done, the row moved"; anything else is rethrown. */
export const CONFLICT_CODES = new Set(['PASS_CONFLICT', 'TEMPLATE_RELEASE_CONFLICT']);
