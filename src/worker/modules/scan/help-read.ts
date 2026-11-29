import type { z } from 'zod';
import type {
  ScanHelpListQuerySchema,
  ScanHelpRequest,
} from '../../../shared/contracts/scan-help.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scopeSessionId } from './actor.ts';
import type { ScanActor } from './guard.ts';
import { helpInReach, responderOf } from './help-claim.ts';
import { expireIfLapsed } from './help-expire.ts';
import { helpError } from './help-raise-errors.ts';
import { helpOf, listHelp } from './repo-help.ts';

type ListQuery = z.infer<typeof ScanHelpListQuerySchema>;
const isKiosk = (actor: ScanActor) => actor.scanner?.deviceRole === 'kiosk';

/** A kiosk reads only the requests it raised itself; answering devices read the session's. */
function assertMay(actor: ScanActor, requesterScannerId: string | null): void {
  if (isKiosk(actor)) {
    if (requesterScannerId !== actor.scanner?.id)
      throw helpError('HELP_RESPONDER_DEVICE', 'A kiosk sees only its own request.');
    return;
  }
  if (actor.scanner && actor.scanner.deviceRole !== 'scan') {
    if (requesterScannerId !== actor.scanner.id)
      throw helpError('HELP_RESPONDER_DEVICE', 'Only a staff device can read this.');
    return;
  }
  responderOf(actor);
}

export async function getHelp(ctx: ServiceContext, actor: ScanActor, id: string) {
  const row = await helpInReach(ctx, actor, id);
  assertMay(actor, row.requester_scanner_id);
  // Holder and photo stay empty until the pass card is wired into the responder view.
  return { request: helpOf(row), card: { holder: null, passLabel: null, photoUrl: null } };
}

export async function listHelpFor(
  ctx: ServiceContext,
  actor: ScanActor,
  query: ListQuery,
): Promise<{ items: ScanHelpRequest[] }> {
  const own = actor.scanner && actor.scanner.deviceRole !== 'scan';
  if (!own) responderOf(actor);
  const mine = own || query.mine === '1';
  const rows = await listHelp(ctx.env.DB, actor.orgId, actor.mode, scopeSessionId(actor) ?? '', {
    open: query.open === '1',
    requesterScannerId: mine ? actor.scanner?.id : undefined,
  });
  const live = await Promise.all(rows.map((r) => expireIfLapsed(ctx, r)));
  return {
    items: live
      .filter((r) => query.open !== '1' || r.state === 'open' || r.state === 'claimed')
      .map(helpOf),
  };
}
