import type { z } from 'zod';
import type {
  ScanHelpListQuerySchema,
  ScanHelpRequest,
} from '../../../shared/contracts/scan-help.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scopeSessionId } from './actor.ts';
import type { ScanActor } from './guard.ts';
import { helpInReach, responderOf } from './help-claim.ts';
import { expireIfLapsed } from './help-expire.ts';
import { helpError } from './help-raise-errors.ts';
import { helpDetail } from './help-read-detail.ts';
import { answered } from './practice-responder.ts';
import { helpOf } from './repo-help.ts';
import { listHelpRead } from './repo-help-read.ts';
import { scanReadAuthority } from './repo-read-authority.ts';
import { ROLE_RANK } from './rules.ts';

type ListQuery = z.infer<typeof ScanHelpListQuerySchema>;
const isScreen = (actor: ScanActor) =>
  !!actor.scanner && !isStaffDeviceRole(actor.scanner.deviceRole);
const owns = (actor: ScanActor, requesterScannerId: string | null) =>
  !!actor.scanner && requesterScannerId === actor.scanner.id;

/** A device always reads its own requests; the session's other requests need Desk or above in it. */
function assertMay(actor: ScanActor, requesterScannerId: string | null): void {
  if (owns(actor, requesterScannerId)) return;
  if (isScreen(actor))
    throw helpError('HELP_RESPONDER_DEVICE', 'A screen sees only its own request.');
  assertDesk(actor);
}

/** The session's other requests: a signed-in Desk or above on a staff device, or an admin of it. */
function assertDesk(actor: ScanActor): void {
  const role = actor.principal === 'admin' ? actor.role : responderOf(actor).role;
  if (!role || ROLE_RANK[role] < ROLE_RANK.desk)
    throw helpError('HELP_ROLE', 'A desk must read this.');
}

export async function getHelp(ctx: ServiceContext, actor: ScanActor, id: string) {
  const found = await helpInReach(ctx, actor, id);
  assertMay(actor, found.requester_scanner_id);
  const row = owns(actor, found.requester_scanner_id) ? await answered(ctx, found) : found;
  return {
    request: helpOf(row),
    ...(await helpDetail(ctx, actor, row, !owns(actor, row.requester_scanner_id))),
  };
}

export async function listHelpFor(
  ctx: ServiceContext,
  actor: ScanActor,
  query: ListQuery,
): Promise<{ items: ScanHelpRequest[]; nextCursor: string | null }> {
  const mine = isScreen(actor) || (!!actor.scanner && query.mine === '1');
  if (!mine) assertDesk(actor);
  const rows = await listHelpRead(
    ctx.env.DB,
    scanReadAuthority(actor, { now: ctx.clock.now() }),
    actor.orgId,
    actor.mode,
    scopeSessionId(actor) ?? '',
    {
      open: query.open === '1',
      requesterScannerId: mine ? actor.scanner?.id : undefined,
      cursor: query.cursor,
      limit: query.limit + 1,
    },
  );
  const more = rows.length > query.limit;
  const page = rows.slice(0, query.limit);
  const live = await Promise.all(
    page.map(async (r) => expireIfLapsed(ctx, mine ? await answered(ctx, r) : r)),
  );
  return {
    nextCursor: more ? (page.at(-1)?.id ?? null) : null,
    items: live
      .filter((r) => query.open !== '1' || r.state === 'open' || r.state === 'claimed')
      .map(helpOf),
  };
}
