import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type {
  ScanHelpAdminQuerySchema,
  ScanHelpRequest,
} from '../../../shared/contracts/scan-help.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { expireIfLapsed } from './help-expire.ts';
import { helpOf } from './repo-help.ts';
import { helpByIdAny, listHelpAdmin } from './repo-help-admin.ts';

const PAGE = 100;

/** An org's requests, filtered; a lapsed one reads as expired. The caller has proven the org. */
export async function listHelpForAdmin(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  query: z.infer<typeof ScanHelpAdminQuerySchema>,
): Promise<{ items: ScanHelpRequest[]; nextCursor: string | null }> {
  const rows = await listHelpAdmin(ctx.env.DB, orgId, mode, { ...query, limit: PAGE + 1 });
  const page = rows.slice(0, PAGE);
  const live = await Promise.all(page.map((row) => expireIfLapsed(ctx, row)));
  return {
    items: live.map(helpOf),
    nextCursor: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null,
  };
}

/** The request and its org, for the route to prove access before it answers. */
export async function findHelpForAdmin(ctx: ServiceContext, mode: Mode, id: string) {
  const row = await helpByIdAny(ctx.env.DB, mode, id);
  return row
    ? { orgId: row.org_id, read: async () => helpOf(await expireIfLapsed(ctx, row)) }
    : null;
}
