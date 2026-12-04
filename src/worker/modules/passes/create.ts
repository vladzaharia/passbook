import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { liftHolderSuppression } from '../holders/repo-suppressions.ts';
import type { TemplateRelease } from '../templates/releases.ts';
import { assertTenantCreateAuthority } from './create-authority.ts';
import { scheduleRequiredIssuanceDelivery } from './create-delivery.ts';
import { captureIssuanceKeyset } from './create-keyset.ts';
import { resolveCreateRelease, validateCreateReview } from './create-release.ts';
import { createPassRowWithRelease } from './create-row.ts';
import type { CreateParams } from './create-types.ts';
import { assertPassDetailReadable, detailOf } from './detail.ts';
import {
  claimIdempotencyKey,
  getIdempotencyKey,
  type IdempotencyRow,
  type Pass,
  releaseIdempotencyKey,
} from './repo.ts';
import { getOrg } from './repo-read-issuance.ts';
import { getPass } from './repo-read-pass.ts';

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Keep every credential reference on the same key material as the captured keyset. */
function snapshotCredentialContext(ctx: ServiceContext): ServiceContext {
  return { ...ctx, env: { ...ctx.env } };
}

/** Builds, stores and inserts a pass; the `pass_created` trigger records version 1. */
export async function createPassRow(ctx: ServiceContext, input: CreateParams): Promise<Pass> {
  const pass = await createPassFromSnapshot(
    ctx,
    structuredClone(input),
    snapshotCredentialContext(ctx),
  );
  await liftOnTenantCreate(ctx, input);
  return pass;
}

/**
 * A tenant adding a person on purpose ends an erasure's hold on automated issuance. A public join
 * (unverified address), a connection sync and an import never lift it.
 */
async function liftOnTenantCreate(ctx: ServiceContext, p: CreateParams): Promise<void> {
  if (p.source === 'manual' && p.execution.kind === 'tenant')
    await liftHolderSuppression(ctx, p.orgId, p.holderEmail ?? null);
}

async function createPassFromSnapshot(
  ctx: ServiceContext,
  p: CreateParams,
  credentialCtx: ServiceContext,
): Promise<Pass> {
  await assertTenantCreateAuthority(ctx, p);
  const keysetCommitment = await captureIssuanceKeyset(credentialCtx, p);
  const release = await resolveCreateRelease(ctx, p);
  return createPassRowWithRelease(ctx, p, release, keysetCommitment, credentialCtx.env);
}

async function issuanceDetail(ctx: ServiceContext, p: CreateParams, pass: Pass) {
  const tenant = p.execution.kind === 'tenant' ? p.execution : undefined;
  const detail = await detailOf(ctx, pass, tenant?.authority, tenant?.additionalAuthority);
  await assertPassDetailReadable(
    ctx,
    pass,
    tenant?.authority,
    detail.reissueRequired,
    tenant?.additionalAuthority,
  );
  return detail;
}

async function replayIdempotentPass(
  ctx: ServiceContext,
  p: CreateParams,
  hash: string,
  existing: IdempotencyRow | null,
) {
  await assertTenantCreateAuthority(ctx, p);
  if (!existing || existing.requestHash !== hash)
    throw new ValidationError(
      'The Idempotency-Key was used with a different request.',
      [],
      'IDEMPOTENCY_KEY_REUSED',
    );
  let pass = existing.resourceId ? await getPass(ctx.env.DB, existing.resourceId, p.orgId) : null;
  if (!pass || pass.mode !== p.mode)
    throw new ConflictError(
      'The original request is still running. Retry shortly.',
      'IDEMPOTENCY_IN_PROGRESS',
    );
  await assertTenantCreateAuthority(ctx, p);
  if (p.sendEmail && p.holderEmail) {
    await scheduleRequiredIssuanceDelivery(ctx, pass.id);
    pass = await getPass(ctx.env.DB, pass.id, p.orgId);
    if (!pass || pass.mode !== p.mode)
      throw new ConflictError('The pass changed. Reload and retry.', 'PASS_CONFLICT');
  }
  const tenant = p.execution.kind === 'tenant' ? p.execution : undefined;
  const detail = await detailOf(ctx, pass, tenant?.authority, tenant?.additionalAuthority);
  await assertTenantCreateAuthority(ctx, p);
  const org = await getOrg(ctx.env.DB, p.orgId);
  if (org?.status !== 'active') throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  await assertPassDetailReadable(
    ctx,
    pass,
    tenant?.authority,
    detail.reissueRequired,
    tenant?.additionalAuthority,
  );
  return detail;
}

/**
 * Admin/API create. With an Idempotency-Key a retry returns the original pass; the same key with a
 * different body is rejected. `serverResolvedRelease` marks a release the server picked for a caller
 * that pinned none: it is not part of the request, so a retry after an approval hashes the same.
 */
export async function createPassIdempotent(
  ctx: ServiceContext,
  input: CreateParams,
  key: string | undefined,
  options: { serverResolvedRelease?: boolean } = {},
) {
  const p = structuredClone(input);
  // Validates the execution first (a missing or unknown one is refused there), then keeps join out: a
  // replay returns the pass behind a key, and a public join link never gets another visitor's card.
  await assertTenantCreateAuthority(ctx, p);
  if (p.execution.kind === 'join') throw new ForbiddenError();
  const credentialCtx = snapshotCredentialContext(ctx);
  if (!key) {
    const made = await createPassFromSnapshot(ctx, p, credentialCtx);
    await liftOnTenantCreate(ctx, p);
    return issuanceDetail(ctx, p, made);
  }
  if (p.reservedPassId !== undefined)
    throw new ConflictError(
      'Retained connection items cannot use an idempotency key.',
      'PASS_CONFLICT',
    );
  const db = ctx.env.DB;
  // A kiosk's key lives in its own namespace and its request hash names the device, so no other principal's
  // key or pass is ever replayed to it. Other kinds keep their stored keys and hashes unchanged.
  const kiosk = p.execution.kind === 'kiosk' ? p.execution : null;
  const storedKey = kiosk ? `kiosk:${kiosk.scannerId}:${key}` : key;
  await assertTenantCreateAuthority(ctx, p);
  const keysetCommitment = await captureIssuanceKeyset(credentialCtx, p);
  validateCreateReview(p);
  const org = await getOrg(db, p.orgId);
  if (org?.status !== 'active') throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const hash = await sha256Hex(
    stableStringify({
      ...p,
      actor: undefined,
      execution: undefined,
      ...(kiosk ? { principal: { kind: 'kiosk', scannerId: kiosk.scannerId } } : {}),
      ...(options.serverResolvedRelease
        ? { templateVersion: undefined, releaseId: undefined, releaseGeneration: undefined }
        : {}),
    }),
  );
  await assertTenantCreateAuthority(ctx, p);
  const existing = await getIdempotencyKey(db, p.orgId, storedKey);
  if (existing) return replayIdempotentPass(ctx, p, hash, existing);
  let release: TemplateRelease;
  try {
    release = await resolveCreateRelease(ctx, p);
  } catch (error) {
    // Another request may have committed this key while the release was being resolved.
    await assertTenantCreateAuthority(ctx, p);
    const raced = await getIdempotencyKey(db, p.orgId, storedKey);
    if (raced) return replayIdempotentPass(ctx, p, hash, raced);
    throw error;
  }
  const passId = ctx.ids.id();
  const tenant = p.execution.kind === 'tenant' ? p.execution : undefined;
  const claimed = await claimIdempotencyKey(
    db,
    p.orgId,
    storedKey,
    hash,
    passId,
    ctx.clock.now(),
    tenant?.authority,
    tenant?.additionalAuthority,
  );
  if (!claimed) {
    await assertTenantCreateAuthority(ctx, p);
    return replayIdempotentPass(ctx, p, hash, await getIdempotencyKey(db, p.orgId, storedKey));
  }
  try {
    const made = await createPassRowWithRelease(
      ctx,
      { ...p, passId },
      release,
      keysetCommitment,
      credentialCtx.env,
    );
    await liftOnTenantCreate(ctx, p);
    return issuanceDetail(ctx, p, made);
  } catch (error) {
    // Release only our unchanged reservation, and only if no raw pass row was committed.
    await releaseIdempotencyKey(db, p.orgId, storedKey, passId, hash);
    throw error;
  }
}
