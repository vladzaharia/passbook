import type { z } from 'zod';
import {
  type EventFeedQuerySchema,
  LATEST_WEBHOOK_API_VERSION,
  type WebhookApiVersion,
} from '../../../shared/contracts/webhooks.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { fenceOf, type WebhookAccess } from './access.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { linksFor } from './links.ts';
import { buildEnvelope } from './payload.ts';
import { listEventDeliveries } from './repo-event-deliveries.ts';
import { feedHead, getFeedEvent, listFeed } from './repo-feed.ts';

type Query = z.infer<typeof EventFeedQuerySchema>;

const cursorOf = async (ctx: ServiceContext, fence: ReturnType<typeof fenceOf>, seq: number) =>
  `ev2.${await encodeCursor(ctx.env, fence, seq)}`;

/**
 * The tail of the org's event journal, ascending by `seq`. `nextCursor` is never null: the last item's
 * cursor, or the input cursor on an empty page. `after=now` returns no items and the head cursor.
 */
export async function page(ctx: ServiceContext, access: WebhookAccess, q: Query) {
  const fence = fenceOf(access);
  const version: WebhookApiVersion = q.apiVersion ?? LATEST_WEBHOOK_API_VERSION;
  if (q.after === 'now')
    return {
      items: [],
      nextCursor: await cursorOf(ctx, fence, await feedHead(ctx.env.DB, fence)),
      hasMore: false,
    };
  const desc = q.order === 'desc';
  if (desc && q.after !== undefined)
    throw new ValidationError('order=desc cannot be combined with after.', [
      { path: 'after', message: 'Not allowed with order=desc.' },
    ]);
  const after = q.after === undefined ? 0 : await decodeCursor(ctx.env, fence, q.after);
  const { rows, hasMore } = await listFeed(ctx.env.DB, fence, {
    after,
    desc,
    types: q.types,
    passId: q.passId,
    requestId: q.requestId,
    limit: q.limit,
  });
  const links = await linksFor(ctx.env.DB, fence.orgId, rows, version);
  // Newest first: the cursor is the newest row's, so a poller continues from the top of the page.
  const last = desc ? rows[0] : rows[rows.length - 1];
  return {
    items: rows.map((row) => buildEnvelope(row, version, false, links.get(row.passId ?? ''))),
    nextCursor: await cursorOf(ctx, fence, last ? last.seq : after),
    hasMore,
  };
}

/** One event by ledger id, so a receiver can re-fetch to confirm what a webhook said. */
export async function one(
  ctx: ServiceContext,
  access: WebhookAccess,
  id: string,
  version?: WebhookApiVersion,
) {
  const row = await getFeedEvent(ctx.env.DB, fenceOf(access), id);
  if (!row) throw new NotFoundError('Event not found.', 'EVENT_NOT_FOUND');
  const v = version ?? LATEST_WEBHOOK_API_VERSION;
  const links = await linksFor(ctx.env.DB, row.orgId, [row], v);
  return buildEnvelope(row, v, false, links.get(row.passId ?? ''));
}

/** The event's deliveries across endpoints; an event the caller cannot see is not found, never an empty list. */
export async function deliveriesOf(ctx: ServiceContext, access: WebhookAccess, id: string) {
  const fence = fenceOf(access);
  if (!(await getFeedEvent(ctx.env.DB, fence, id)))
    throw new NotFoundError('Event not found.', 'EVENT_NOT_FOUND');
  const rows = await listEventDeliveries(ctx.env.DB, fence, id);
  return {
    items: rows.map(({ eventSeq: _seq, type, ...r }) => ({ ...r, type: type as never })),
  };
}
