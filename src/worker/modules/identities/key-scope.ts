import type { IdentityDto } from '../../../shared/contracts/identities.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { toDtos } from './dto.ts';
import { getIdentityRow, pageIdentityRows } from './repo.ts';

/** The org an identity signs for; null for a platform identity or an unknown id (the service answers that). */
export async function identityOrgOf(ctx: ServiceContext, id: string): Promise<string | null> {
  return (await getIdentityRow(ctx.env.DB, id))?.org_id ?? null;
}

/** The list a platform key reads: every identity but those of personal organizations. */
export async function listKeyIdentities(
  ctx: ServiceContext,
  query: { cursor?: string | undefined; limit: number },
): Promise<{ items: IdentityDto[]; nextCursor: string | null }> {
  const rows = await pageIdentityRows(
    ctx.env.DB,
    query.cursor,
    query.limit + 1,
    undefined,
    undefined,
    undefined,
    true,
  );
  const page = rows.slice(0, query.limit);
  return {
    items: await toDtos(ctx, page),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}
