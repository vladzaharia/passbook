import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type {
  ScanHelpAdminQuerySchema,
  ScanHelpRequest,
} from '../../../shared/contracts/scan-help.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { assertLive } from './help-claim.ts';
import { expireIfLapsed } from './help-expire.ts';
import { helpError, ringHelp } from './help-raise-errors.ts';
import { helpById, helpOf } from './repo-help.ts';
import { helpByIdAny, listHelpAdmin } from './repo-help-admin.ts';
import { decideHelp } from './repo-help-transition.ts';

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

/**
 * An admin closes a request without deciding it: `handled` or `cancelled`, never approve or deny.
 * The same admin repeating the same close gets the row as it is, as on the device route.
 */
export async function resolveHelpForAdmin(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  userId: string,
  id: string,
  outcome: 'handled' | 'cancelled',
): Promise<ScanHelpRequest> {
  const found = await helpById(ctx.env.DB, orgId, mode, id);
  if (!found) throw new NotFoundError('Request not found.', 'HELP_NOT_FOUND');
  const row = await expireIfLapsed(ctx, found);
  if (mode === 'live') await requireEntitled(ctx, orgId, 'scanning.approvals');
  if (row.state === outcome && row.decided_by_user_id === userId) return helpOf(row);
  assertLive(row);
  const now = ctx.clock.now();
  const done = await decideHelp(
    ctx.env.DB,
    { orgId, mode, id, from: ['open', 'claimed'], version: row.version, now },
    {
      state: outcome,
      decided_by_user_id: userId,
      decided_at: now,
      resolved_by: 'admin',
    },
    null,
    (applied) =>
      auditStmtWhere(
        ctx.env.DB,
        ctx,
        {
          orgId,
          actorType: 'user',
          actorId: userId,
          action: `scan.help.${outcome}`,
          targetType: 'scan_help_request',
          targetId: id,
          detail: { topic: row.topic, requesterScannerId: row.requester_scanner_id },
        },
        applied.sql,
        applied.params,
      ),
  );
  const after = await helpById(ctx.env.DB, orgId, mode, id);
  if (!done || !after) throw helpError('HELP_STALE', 'The request changed. Reload.');
  ctx.log.info(`scan.help.${outcome}`, { orgId, code: row.topic });
  await ringHelp(
    ctx,
    { orgId, mode },
    { scannerId: row.requester_scanner_id },
    { id, state: outcome },
  );
  await ringHelp(
    ctx,
    { orgId, mode },
    { sessionId: row.session_id },
    { id, expiresAt: after.expires_at, level: after.level },
  );
  return helpOf(after);
}
