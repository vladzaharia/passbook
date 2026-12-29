import type { SessionAuth } from '../../platform/auth.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { isSharedSunSlug } from '../nfc/repo-sun.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { projectedHandle, unlinkMedia } from './repo-projected.ts';
import {
  addMedia,
  assignMedia,
  linkMedia,
  markLost,
  registerIssuerTarget,
} from './repo-shared-sun.ts';

function issuer(admin: SessionAuth) {
  if (!admin.roles.includes('admin')) throw new ForbiddenError();
}

function tenant(authority: TenantPassWrite, capability: 'passes:read' | 'passes:operate') {
  if (
    authority.kind !== 'session' ||
    authority.mode !== 'test' ||
    authority.capability !== capability
  )
    throw new ForbiddenError();
}

async function commit<T>(work: Promise<T>) {
  try {
    return await work;
  } catch (error) {
    const info = classifyD1Error(error, { triggers: true });
    if (
      info?.kind === 'unique' ||
      (info?.kind === 'trigger' &&
        [
          'shared issuer registration unavailable',
          'issuer assignment unavailable',
          'issuer beneficiary mismatch',
          'invalid issuer transition',
        ].includes(info.detail))
    )
      throw new ConflictError('The issuer record changed.', 'CARRIER_CHANGED');
    throw error;
  }
}

/** Private simulator input. A tenant credential or Live stock receipt cannot enter this Test namespace. */
export async function importSharedStock(
  ctx: ServiceContext,
  admin: SessionAuth,
  input: { issuer: string; slug: string; digest: string },
) {
  issuer(admin);
  if (
    input.issuer !== 'passbook-test' ||
    !isSharedSunSlug(input.slug) ||
    !/^pb-[a-z0-9-]{1,61}$/.test(input.slug) ||
    !/^[a-f0-9]{64}$/.test(input.digest)
  )
    throw new ForbiddenError();
  return commit(addMedia(ctx, admin, input));
}

export async function assignSharedStock(
  ctx: ServiceContext,
  admin: SessionAuth,
  holder: SessionAuth,
  mediaId: string,
) {
  issuer(admin);
  return commit(assignMedia(ctx, admin, holder, mediaId));
}

export async function addSharedHandle(
  ctx: ServiceContext,
  admin: SessionAuth,
  holder: SessionAuth,
  assignmentId: string,
  relationshipId: string,
) {
  issuer(admin);
  const handle = ctx.ids.token();
  await commit(
    linkMedia(ctx, admin, holder, assignmentId, relationshipId, await sha256Hex(handle)),
  );
  return { handle };
}

export async function removeSharedHandle(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  handle: string,
) {
  tenant(authority, 'passes:operate');
  await unlinkMedia(ctx, authority, await sha256Hex(handle));
}

export async function sharedPass(ctx: ServiceContext, authority: TenantPassWrite, handle: string) {
  tenant(authority, 'passes:read');
  return projectedHandle(ctx, authority, await sha256Hex(handle));
}

export async function loseSharedStock(ctx: ServiceContext, admin: SessionAuth, mediaId: string) {
  issuer(admin);
  await commit(markLost(ctx, admin, mediaId));
}

/** Private receipt only. The caller is the fixed issuer service, not a tenant-selected keyset. */
export async function registerSharedTarget(
  ctx: ServiceContext,
  admin: SessionAuth,
  mediaId: string,
  issuerOrgId: string,
  target: { tagId: string; keysetId: string; keyVersion: number },
) {
  issuer(admin);
  return commit(registerIssuerTarget(ctx, admin, mediaId, issuerOrgId, target));
}
