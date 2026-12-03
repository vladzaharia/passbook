import { ConnectionModeSchema } from '../../../shared/contracts/connections.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { isJobContext, type ServiceContext } from '../../platform/service-context.ts';
import type { CreateParams } from './create-types.ts';
import type { TenantPassWrite } from './http.ts';
import { tenantOrgAccessRevision, tenantPassAuthorityValid } from './repo-authority.ts';
import { reissuePrincipalValid, starterFits } from './repo-bulk-principal.ts';
import { connectionForPass } from './repo-read-connection.ts';

const DIGEST = /^[A-Za-z0-9_-]{43}$/;
/** The ledger digests are keyed 256-bit digests (base64url) or absent, never a raw address, cookie or field. */
const validJoinKeys = (keys: CreateParams['joinKeys']): boolean =>
  keys === undefined ||
  [keys.ipKey, keys.deviceKey, keys.fieldsHash].every((k) => k === null || DIGEST.test(k));

/** A suspended (or suspended and reactivated) org is a distinct refusal from a lost membership or key. */
async function assertOrgUnchanged(ctx: ServiceContext, authority: TenantPassWrite): Promise<void> {
  const current = await tenantOrgAccessRevision(ctx.env.DB, authority.orgId);
  if (current === null || current !== authority.orgAccessRevision)
    throw new ForbiddenError(
      'Organization access changed. Reload and retry.',
      'ORG_ACCESS_CHANGED',
    );
}

export async function assertTenantCreateAuthority(
  ctx: ServiceContext,
  p: CreateParams,
): Promise<void> {
  const execution = p.execution;
  if (
    !execution ||
    (execution.kind !== 'tenant' &&
      execution.kind !== 'connection' &&
      execution.kind !== 'system' &&
      execution.kind !== 'deferred' &&
      execution.kind !== 'join' &&
      execution.kind !== 'kiosk')
  )
    throw new ForbiddenError();
  // The kiosk source belongs to the kiosk execution alone, in both directions.
  if ((p.source === 'kiosk') !== (execution.kind === 'kiosk')) throw new ForbiddenError();
  if (p.joinKeys !== undefined && execution.kind !== 'join') throw new ForbiddenError();
  // An import's create holds only while its starter does: a job context, this org and mode, the revisions captured at the start.
  if (
    execution.kind === 'deferred' &&
    (!isJobContext(ctx) ||
      p.source !== 'manual' ||
      !starterFits(execution.starter, p.orgId, p.mode) ||
      !(await reissuePrincipalValid(ctx.env.DB, p.orgId, execution.starter, ctx.clock.now())))
  )
    throw new ForbiddenError();
  if (
    execution.kind === 'join' &&
    (p.source !== 'manual' ||
      p.connectionId ||
      p.externalId ||
      p.serial !== undefined ||
      p.identityId !== undefined ||
      p.reservedPassId !== undefined ||
      p.passId !== undefined ||
      !validJoinKeys(p.joinKeys) ||
      p.retainedClaim !== undefined ||
      p.actor.type !== 'system' ||
      p.actor.id !== `join:${execution.linkId}` ||
      typeof execution.generation !== 'number' ||
      !Number.isSafeInteger(execution.generation) ||
      execution.generation < 1 ||
      !Number.isSafeInteger(execution.orgDailyCap) ||
      execution.orgDailyCap < 1)
  )
    throw new ForbiddenError();
  // The device is the actor. Its row is re-proved in the grant; this refuses a malformed call before any write.
  if (
    execution.kind === 'kiosk' &&
    (p.connectionId ||
      p.externalId ||
      p.serial !== undefined ||
      p.identityId !== undefined ||
      p.brandId !== undefined ||
      p.externalRef ||
      p.reservedPassId !== undefined ||
      p.joinKeys !== undefined ||
      p.retainedClaim !== undefined ||
      p.replacement ||
      typeof execution.scannerId !== 'string' ||
      execution.scannerId.length === 0 ||
      !Number.isSafeInteger(execution.credentialEpoch) ||
      execution.credentialEpoch < 0 ||
      p.actor.type !== 'scanner' ||
      p.actor.id !== execution.scannerId)
  )
    throw new ForbiddenError();
  if (
    execution.kind === 'connection' &&
    (p.source !== 'connection' ||
      !p.connectionId ||
      execution.connectionId !== p.connectionId ||
      typeof execution.generation !== 'number' ||
      !Number.isSafeInteger(execution.generation) ||
      execution.generation < 1 ||
      execution.generation !== p.connectionGeneration)
  )
    throw new ForbiddenError();
  const tenant = execution.kind === 'tenant' ? execution : undefined;
  const authority = tenant?.authority;
  if (tenant && !authority) throw new ForbiddenError();
  if (
    authority &&
    (authority.orgId !== p.orgId ||
      authority.mode !== p.mode ||
      (authority.kind !== 'session' && authority.kind !== 'api_key') ||
      (authority.kind === 'session' && authority.capability !== 'passes:operate') ||
      (authority.kind === 'api_key' && authority.scope !== 'passes:write') ||
      !(await tenantPassAuthorityValid(ctx.env.DB, authority, ctx.clock.now())))
  ) {
    if (authority && authority.orgId === p.orgId && authority.mode === p.mode)
      await assertOrgUnchanged(ctx, authority);
    throw new ForbiddenError();
  }
  if (
    tenant?.sampleScannerScope !== undefined &&
    (p.source !== 'manual' ||
      p.mode !== 'test' ||
      tenant.additionalAuthority?.kind !== 'session' ||
      tenant.additionalAuthority.capability !== 'scanning:manage')
  )
    throw new ForbiddenError();
  const additional = tenant?.additionalAuthority;
  if (
    additional &&
    (!authority ||
      additional.orgId !== p.orgId ||
      additional.mode !== p.mode ||
      (authority.kind === 'session'
        ? additional.kind !== 'session' ||
          additional.userId !== authority.userId ||
          additional.sessionId !== authority.sessionId ||
          additional.membershipId !== authority.membershipId
        : additional.kind !== 'api_key' ||
          additional.keyId !== authority.keyId ||
          additional.keyOrgId !== authority.keyOrgId) ||
      !(await tenantPassAuthorityValid(ctx.env.DB, additional, ctx.clock.now())))
  )
    throw new ForbiddenError();
  if (p.source === 'connection' && p.mode !== 'live')
    throw new ConflictError('Connection syncs require Live mode.', 'MODE_MISMATCH');
  if (p.source === 'connection' && p.expectedConnectionMode === undefined)
    throw new ConflictError(
      'The connection run is missing its original strategy.',
      'PASS_CONFLICT',
    );
  if (
    p.expectedConnectionMode !== undefined &&
    (!p.connectionId || !ConnectionModeSchema.options.includes(p.expectedConnectionMode))
  )
    throw new ConflictError('The connection context is invalid.', 'PASS_CONFLICT');
  if (p.source === 'connection') {
    if (
      !p.connectionId ||
      typeof p.connectionGeneration !== 'number' ||
      !Number.isSafeInteger(p.connectionGeneration) ||
      p.connectionGeneration < 1
    )
      throw new ConflictError(
        'The connection run is missing its original context.',
        'PASS_CONFLICT',
      );
    const connection = await connectionForPass(
      ctx.env.DB,
      p.connectionId,
      p.orgId,
      p.mode,
      p.expectedConnectionMode,
    );
    if (!connection || connection.generation !== p.connectionGeneration)
      throw new ConflictError('The connection changed. Reload and retry.', 'PASS_CONFLICT');
  }
}
