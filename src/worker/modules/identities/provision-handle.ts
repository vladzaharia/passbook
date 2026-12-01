import { entitlementsOf } from '../../platform/entitlements.ts';
import {
  ConflictError,
  FeatureLimitError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getBrand } from '../brands/repo.ts';
import { getOrgRow } from '../orgs/repo.ts';
import { HANDLE_PATTERN, handleBase, handleCandidates, RESERVED_HANDLES } from './handles.ts';
import { beginStep, patchRef } from './provision-run.ts';
import {
  appleSlotsUsed,
  handleUsed,
  heldHandle,
  orgBrandHandle,
  reserveHandle,
} from './repo-handles.ts';
import { handleOwner } from './repo-runs.ts';

const ORG_PART = 12;
const WITH_SUFFIX = 27;

/** The base handle: the org's slug, or for a brand the org's handle (12) plus the brand's name, cut to 27. */
async function baseOf(ctx: ServiceContext, orgId: string, slug: string, brandId: string | null) {
  if (!brandId) return handleBase(slug);
  const brand = await getBrand(ctx.env.DB, orgId, brandId);
  if (!brand) throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  const orgPart = (await orgBrandHandle(ctx.env.DB, orgId)) ?? handleBase(slug);
  return (orgPart.slice(0, ORG_PART) + handleBase(brand.name)).slice(0, WITH_SUFFIX);
}

/**
 * Reserves the handle for the run's (org, brand): the one it already holds, the requested one, or the base with
 * `2`, `3` on a collision. A handle another brand reserved, or any an identity used, is never reused.
 */
export async function stepHandle(ctx: ServiceContext, runId: string): Promise<string> {
  const { run, ref } = await beginStep(ctx, runId, 'handle');
  const db = ctx.env.DB;
  const org = run.org_id ? await getOrgRow(db, run.org_id) : null;
  if (!org) throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const brandId = run.brand_id;
  const held = await heldHandle(db, org.id, brandId);
  if (held) {
    if (ref.requestedHandle && ref.requestedHandle !== held)
      throw new ValidationError(
        'This organization already has a handle.',
        [],
        'IDENTITY_HANDLE_FIXED',
      );
    await patchRef(ctx, runId, { handle: held });
    return held;
  }
  const explicit = ref.requestedHandle;
  const base = explicit ?? (await baseOf(ctx, org.id, org.slug, brandId));
  if (!HANDLE_PATTERN.test(base))
    throw new ValidationError(
      'The handle needs 2 to 30 lowercase letters or digits.',
      [],
      'IDENTITY_HANDLE_INVALID',
    );
  if (RESERVED_HANDLES.has(base))
    throw new ValidationError(
      'This handle is reserved. Choose another.',
      [],
      'IDENTITY_HANDLE_RESERVED',
    );
  const limit = (await entitlementsOf(ctx, org.id))['identity.managed'];
  const cap = typeof limit === 'number' ? limit : Number.MAX_SAFE_INTEGER;
  let chosen: string | undefined;
  for (const candidate of explicit ? [base] : handleCandidates(base)) {
    let owner = await handleOwner(db, candidate);
    if (!owner) {
      await reserveHandle(db, {
        handle: candidate,
        orgId: org.id,
        brandId,
        runId,
        limit: cap,
        now: ctx.clock.now(),
      });
      owner = await handleOwner(db, candidate);
      if (!owner)
        throw new FeatureLimitError({
          key: 'identity.managed',
          limit: cap,
          used: await appleSlotsUsed(db, org.id, brandId, runId),
        });
    }
    if (owner.orgId === org.id && owner.brandId === brandId && !(await handleUsed(db, candidate))) {
      chosen = candidate;
      break;
    }
  }
  if (!chosen)
    throw new ConflictError('This handle is taken. Choose another.', 'IDENTITY_HANDLE_TAKEN');
  await patchRef(ctx, runId, { handle: chosen });
  ctx.log.info('identity.handle_reserved', { runId, orgId: org.id, brandId, handle: chosen });
  return chosen;
}
