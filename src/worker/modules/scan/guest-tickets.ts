import type {
  GuestTicketPage,
  GuestTicketRequest,
} from '../../../shared/contracts/scan-guest-tickets.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { guestEvent } from './guest-allowances.ts';
import type { GuestManager } from './repo-guest-allowances.ts';
import { reserveGuestTicket, ticketRows } from './repo-guest-tickets.ts';

export async function guestTicketPage(
  ctx: ServiceContext,
  authority: GuestManager,
  id: string,
  cursor?: string,
): Promise<GuestTicketPage> {
  const event = await guestEvent(ctx, authority, id);
  const rows = await ticketRows(ctx, authority, event, { cursor });
  const items = rows.slice(0, 30).map(({ passId, ownerGeneration, ticketId }) => ({
    passId,
    ownerGeneration,
    assigned: ticketId !== null,
  }));
  return {
    eventRevision: event.configEpoch,
    items,
    nextCursor: rows.length > 30 ? (items[29]?.passId ?? null) : null,
  };
}

export async function assignGuestTicket(
  ctx: ServiceContext,
  authority: GuestManager,
  id: string,
  input: GuestTicketRequest,
) {
  const event = await guestEvent(ctx, authority, id);
  const [pass] = await ticketRows(ctx, authority, event, { passId: input.passId });
  if (
    !pass ||
    pass.ownerGeneration !== input.ownerGeneration ||
    event.configEpoch !== input.eventRevision
  )
    throw new ConflictError('Reload the event and choose the ticket again.', 'SCAN_EVENT_CHANGED');
  if (!pass.ticketId) await reserveGuestTicket(ctx, authority, event, input);
  return { passId: pass.passId, ownerGeneration: pass.ownerGeneration, assigned: true as const };
}
