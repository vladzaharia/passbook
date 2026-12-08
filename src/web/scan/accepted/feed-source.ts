import type { AcceptedPasses, AcceptedTicket } from '../../../shared/contracts/scan-accepted.ts';
import { DEMO_QUAD_CODE } from '../../../shared/quad-code.ts';
import type { TicketProps } from '../../paper/ticket-parts.tsx';
import type { FormsData } from '../../pass-forms/types.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { type AcceptedPass, formsOf } from './model.ts';
import type { AcceptedSource } from './source.ts';

/** Only the paired staff devices read the feed; the server refuses every other type as well. */
export const hasAcceptedFeed = (type: string | undefined): boolean =>
  type === 'scanner' || type === 'operator';

const ticketOf = ({ code: _symbol, ...t }: AcceptedTicket): TicketProps => ({
  ...t,
  quad: DEMO_QUAD_CODE,
  drawing: t.drawing as unknown as TicketProps['drawing'],
});

/**
 * One `AcceptedPass` per template. Image URLs stay as the server wrote them (`/api/v1/scan/accepted-passes/.../assets/...?v=`):
 * the device cookie rides on same-origin image requests. A card or paper ticket is `TicketProps` as sent; the device adds nothing.
 */
export function acceptedPassesOf(feed: AcceptedPasses): AcceptedPass[] {
  const now = new Date(feed.now);
  return feed.templates.map((t) => {
    const data: FormsData = {
      org: feed.org,
      template: t.name,
      holder: feed.holder,
      passJson: t.passJson,
      view: t.view,
      now,
      timeZone: feed.timeZone,
      ...(t.card ? { card: ticketOf(t.card) } : {}),
      ...(t.paper ? { paper: ticketOf(t.paper) } : {}),
    };
    return { id: t.id, name: t.name, forms: formsOf(data), data };
  });
}

/** The feed for the device's own session. Never stored: not in the offline store, not in a cache. */
export const feedSource = (api: Pick<ScanApi, 'acceptedPasses'>): AcceptedSource => ({
  load: async (signal) => acceptedPassesOf(await api.acceptedPasses({ signal })),
});
