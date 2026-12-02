import { assertCanSign } from '../../../passkit/index.ts';
import type { OperationDto } from '../../../shared/contracts/operations.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { getBrand } from '../brands/repo.ts';
import { intermediatePem } from '../identities/env-identity.ts';
import { getIdentityRow } from '../identities/repo.ts';
import { sendOperationRun } from '../operations/jobs.ts';
import { startOperation } from '../operations/start.ts';
import { depsOf } from './deps.ts';
import { dropOrphanParams, insertParams } from './repo-identity-move.ts';
import { countCandidates, type MoveCounts, ORG_SCOPE } from './repo-identity-move-candidates.ts';
import { getOrg } from './repo-read-issuance.ts';

export interface MoveInput {
  orgId: string;
  fromIdentityId: string;
  /** Default: the org's current issuing identity. */
  toIdentityId?: string | null;
  /** Scopes: only the passes of this brand (null: the organization's own) and of this template. */
  brandId?: string | null | undefined;
  templateId?: string | undefined;
  /** The replacements' brand: absent keeps each pass's brand, null is the organization. */
  toBrandId?: string | null | undefined;
  /** A caller-derived operation id (`operationIdFor`): a repeat of the same start answers the same operation. */
  id?: string;
}

/**
 * Runs the checks `signPass` makes on the target's certificate, for the pass type and team it signs as, so a target
 * that cannot sign is refused before a row is planned instead of failing the first replacement. Only the
 * certificate is read, never the key. An identity with no certificate to read cannot sign either.
 */
async function assertTargetSigns(
  ctx: ServiceContext,
  target: {
    certificate?: string | null | undefined;
    passTypeIdentifier?: string | undefined;
    teamIdentifier?: string | undefined;
  },
) {
  if (!target.certificate)
    throw new NotFoundError('Signing identity is not configured.', 'IDENTITY_NOT_CONFIGURED');
  const { passTypeIdentifier, teamIdentifier } = target;
  try {
    await assertCanSign(
      { certificate: target.certificate, intermediate: intermediatePem(ctx.env) },
      {
        now: new Date(ctx.clock.now()),
        ...(passTypeIdentifier && teamIdentifier
          ? { expectedIdentity: { passTypeIdentifier, teamIdentifier } }
          : {}),
      },
    );
  } catch (error) {
    const why = (error as { code?: unknown }).code;
    if (why === 'SIGN_CERT_NOT_VALID')
      throw new ConflictError(
        'The new identity has expired. Renew it, then try again.',
        'IDENTITY_EXPIRED',
      );
    if (why === 'SIGN_INTERMEDIATE_EXPIRED')
      throw new ConflictError(
        'The Apple intermediate certificate has expired. Update it, then try again.',
        'IDENTITY_INTERMEDIATE_EXPIRED',
      );
    if (why === 'SIGN_IDENTITY_MISMATCH')
      throw new ConflictError(
        "The new identity's certificate is for another pass type or team. Upload the right one.",
        'IDENTITY_CERT_MISMATCH',
      );
    throw new ConflictError(
      'The new identity does not chain to the Apple intermediate. Check it, then try again.',
      'IDENTITY_CHAIN_INVALID',
    );
  }
}

/** The identities and the org of a move, refused early: a move to an identity that cannot issue never starts. */
async function checked(ctx: ServiceContext, input: MoveInput, keyless = false) {
  const org = await getOrg(ctx.env.DB, input.orgId);
  if (org?.status !== 'active') throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  // The brands belong to this org (the target one is active); a foreign id never reaches a pass row.
  if (input.brandId && !(await getBrand(ctx.env.DB, input.orgId, input.brandId)))
    throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  if (input.toBrandId) {
    const target = await getBrand(ctx.env.DB, input.orgId, input.toBrandId);
    if (target?.status !== 'active') throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  }
  const { identities } = depsOf(ctx.env);
  // A dry run reads metadata only: the signing key is checked when the move starts and when it issues.
  const peek = keyless && identities.peekById && identities.peekForOrg;
  const from = peek
    ? await identities.peekById?.(input.fromIdentityId)
    : await identities.byId(input.fromIdentityId);
  // The target must be reachable from the target brand; without one, from the scoped brand (2.2 step 1).
  const brandId = input.toBrandId !== undefined ? input.toBrandId : input.brandId;
  const scope = brandId === undefined ? undefined : { brandId };
  const to = peek
    ? await identities.peekForOrg?.(input.orgId, input.toIdentityId, ctx.clock.now(), scope)
    : await identities.forOrg(input.orgId, input.toIdentityId, ctx.clock.now(), scope);
  if (!from || !to) throw new NotFoundError('Signing identity not found.', 'IDENTITY_NOT_FOUND');
  // With no brand named, a brand's own identity has no pass it could sign for.
  if (scope === undefined && (await getIdentityRow(ctx.env.DB, to.id))?.brand_id)
    throw new ConflictError('This identity belongs to a brand.', 'IDENTITY_BRAND_MISMATCH');
  if (from.id === to.id)
    throw new ConflictError('The passes are already on that identity.', 'IDENTITY_MOVE_SAME');
  await assertTargetSigns(
    ctx,
    'material' in to
      ? {
          certificate: to.material.certificate,
          passTypeIdentifier: to.passTypeIdentifier,
          teamIdentifier: to.teamIdentifier,
        }
      : to,
  );
  return { fromId: from.id, toId: to.id };
}

/** `identity_moves.brand_id` holds ORG_SCOPE for the organization's own passes; NULL is any brand. */
const brandScope = (brandId: string | null | undefined) =>
  brandId === undefined ? null : (brandId ?? ORG_SCOPE);

const scopeOf = (input: MoveInput) => ({
  brandId: brandScope(input.brandId),
  templateId: input.templateId ?? null,
});

/** The dry run: what a move would touch. Nothing is written. */
export async function previewIdentityMove(
  ctx: ServiceContext,
  input: MoveInput,
): Promise<MoveCounts & { toIdentityId: string }> {
  const { fromId, toId } = await checked(ctx, input, true);
  return {
    ...(await countCandidates(ctx.env.DB, input.orgId, fromId, scopeOf(input))),
    toIdentityId: toId,
  };
}

/** Starts the operation (queued, run by a job). The route owns authority, step-up and the idempotency key. */
export async function startIdentityMove(
  ctx: ServiceContext,
  by: { userId: string },
  input: MoveInput,
): Promise<OperationDto> {
  const { fromId, toId } = await checked(ctx, input);
  const db = ctx.env.DB;
  const id = input.id ?? ctx.ids.id();
  const params = {
    op_id: id,
    org_id: input.orgId,
    from_identity_id: fromId,
    to_identity_id: toId,
    brand_id: brandScope(input.brandId),
    template_id: input.templateId ?? null,
    to_brand_set: input.toBrandId !== undefined ? 1 : 0,
    to_brand_id: input.toBrandId ?? null,
  };
  const fresh = await insertParams(db, params, ctx.clock.now());
  let op: OperationDto;
  try {
    op = await startOperation(ctx, {
      id,
      kind: 'identity.move',
      target: { type: 'org', id: input.orgId },
      actor: { type: 'user', id: by.userId },
      subject: { orgId: input.orgId },
    });
  } catch (error) {
    await dropOrphanParams(db, id);
    throw error;
  }
  if (fresh)
    await recordAudit(ctx, {
      orgId: input.orgId,
      actorType: 'user',
      actorId: by.userId,
      action: 'identity.move_started',
      targetType: 'operation',
      targetId: id,
      detail: { from: fromId, to: toId },
    });
  if (op.status === 'queued') await sendOperationRun(ctx, id, op.attempt);
  return op;
}
