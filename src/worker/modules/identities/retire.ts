import type { IdentityDto } from '../../../shared/contracts/identities.ts';
import type { Actor } from '../../platform/context.ts';
import { run } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor, recordAudit } from '../audit/service.ts';
import { getBrand } from '../brands/repo.ts';
import { getOrgRow } from '../orgs/repo.ts';
import { toDto } from './dto.ts';
import { getIdentityRow, type IdentityRow } from './repo.ts';

/** The org's own identity row an org-scoped call may retire; anything else is not found. */
export async function requireRetirable(ctx: ServiceContext, id: string): Promise<IdentityRow> {
  const row = await getIdentityRow(ctx.env.DB, id);
  if (!row || row.org_id === null || row.source !== 'db' || row.purpose !== 'passes')
    throw new NotFoundError('Signing identity not found.', 'IDENTITY_NOT_FOUND');
  return row;
}

/**
 * Retirement is final: it stops new passes for good (`issuing = 0`) while passes already issued keep updating.
 * The migration's triggers keep PATCH from reopening it.
 */
export async function retireIdentity(
  ctx: ServiceContext,
  actor: Actor,
  row: IdentityRow,
  confirm: string,
): Promise<IdentityDto> {
  if (row.retired_at !== null)
    throw new ConflictError('This signing identity is already retired.', 'IDENTITY_RETIRED');
  const orgId = row.org_id as string;
  const name = row.brand_id
    ? (await getBrand(ctx.env.DB, orgId, row.brand_id))?.name
    : (await getOrgRow(ctx.env.DB, orgId))?.name;
  if (confirm !== name)
    throw new ValidationError(
      'Type the name to confirm.',
      [{ path: 'confirm', message: 'Does not match.' }],
      'IDENTITY_RETIRE_CONFIRM',
    );
  const { changes } = await run(
    ctx.env.DB,
    'UPDATE signing_identities SET retired_at = ?, issuing = 0 WHERE id = ? AND retired_at IS NULL',
    [ctx.clock.now(), row.id],
  );
  if (changes === 0)
    throw new ConflictError('This signing identity is already retired.', 'IDENTITY_RETIRED');
  await recordAudit(ctx, {
    ...auditActor(actor),
    orgId,
    action: 'identity.retired',
    targetType: 'identity',
    targetId: row.id,
    detail: { brandId: row.brand_id },
  });
  return toDto(ctx, (await getIdentityRow(ctx.env.DB, row.id)) as IdentityRow);
}
