import type { z } from 'zod';
import type { AgreementAcceptanceListSchema } from '../../../shared/contracts/scan-agreements.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import type { PassScope } from '../passes/scope.ts';
import { acceptancesOfPass } from './repo-acceptances.ts';

/** The contract's bound. A pass is one walk-in's (at most 5 people), so it holds a handful. */
const LIMIT = 100;

/** What a pass's acceptances show: the signer and the words signed, never the signature itself. */
export async function listPassAcceptances(
  ctx: ServiceContext,
  passId: string,
  scope: PassScope,
): Promise<z.infer<typeof AgreementAcceptanceListSchema>> {
  const pass = await getPass(ctx.env.DB, passId, scope);
  // A session may read a pass of either mode by id; its agreements belong to the mode it is in.
  if (!pass || pass.mode !== scope.mode)
    throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  const rows = await acceptancesOfPass(ctx.env.DB, pass.orgId, pass.mode, pass.id, LIMIT + 1);
  if (rows.length > LIMIT)
    ctx.log.warn('agreements.list_capped', { orgId: pass.orgId, code: 'AGREEMENTS_LIST_CAPPED' });
  return { items: rows.slice(0, LIMIT) };
}
