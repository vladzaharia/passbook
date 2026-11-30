import type { Json } from '../../../shared/contracts/common.ts';
import { WEBHOOK_DATA_SCHEMAS } from '../../../shared/contracts/webhooks-events.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorLink, OutboundEvent, OutboundEventKind } from '../../connectors/types.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getConnection } from './repo.ts';
import {
  commitFeed,
  type FeedRow,
  feedHasSeq,
  firstSeqAfter,
  jumpCursor,
  linksOfPasses,
  listFeedTargets,
  type NewOp,
  type OutboundRow,
  readFeed,
} from './repo-ops.ts';
import { prepare } from './runtime.ts';

export const FEED_BATCH = 100;
const TARGETS_PER_TICK = 50;

function eventOf(row: FeedRow): OutboundEvent | null {
  const schema = WEBHOOK_DATA_SCHEMAS[row.type as OutboundEventKind];
  if (!schema) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(row.data);
  } catch {
    return null;
  }
  const data = schema.safeParse(raw);
  if (!data.success) return null;
  return {
    id: row.event_id,
    type: row.type as OutboundEventKind,
    occurredAt: row.at,
    passId: row.pass_id,
    data: data.data as Record<string, Json>,
  };
}

/** Events past the cursor become queued ops, in order, once per op key. Never calls the vendor. */
export async function runFeed(
  ctx: ServiceContext,
  target: OutboundRow,
  options: { batchSize?: number } = {},
): Promise<number> {
  const db = ctx.env.DB;
  const conn = await getConnection(db, target.connection_id);
  if (!conn?.enabled) return 0;
  const def = connectors.get(conn.connectorType);
  const caps = def?.capabilities;
  if (!def?.mapEvent || !caps?.outbound || !caps.write) return 0;
  const now = ctx.clock.now();
  let cursor = target.cursor;

  if (target.known_next !== null && !(await feedHasSeq(db, conn.orgId, target.known_next))) {
    const next = await firstSeqAfter(db, conn.orgId, cursor);
    ctx.log.error('connection.feed_gap', {
      code: 'CONNECTION_FEED_GAP',
      connectionId: conn.id,
      orgId: conn.orgId,
      expectedSeq: target.known_next,
    });
    const to = next === null ? target.known_next : next - 1;
    if (!(await jumpCursor(db, conn.id, cursor, to, next, now))) return 0;
    cursor = to;
  }

  const rows = await readFeed(db, conn.orgId, cursor, options.batchSize ?? FEED_BATCH);
  if (rows.length === 0) return 0;
  const { cc } = await prepare(ctx, conn);
  const wanted = new Set<string>(caps.outbound.events);
  const ops: NewOp[] = [];
  const links = await linksOfPasses(
    db,
    conn.id,
    rows.flatMap((r) => (r.pass_id ? [r.pass_id] : [])),
  );
  for (const row of rows) {
    if (!wanted.has(row.type)) continue;
    const event = eventOf(row);
    if (!event) continue;
    const found = row.pass_id ? links.get(row.pass_id) : undefined;
    const link: ConnectorLink | null = found
      ? {
          object: found.object_type,
          externalId: found.external_id,
          state: found.state,
          primary: found.role === 'primary',
        }
      : null;
    const seen = new Set<string>();
    for (const op of def.mapEvent(cc, event, link)) {
      const allowed = caps.write.objects[op.object];
      if (!allowed?.includes(op.kind) || seen.has(op.object)) continue;
      seen.add(op.object);
      ops.push({
        id: ctx.ids.id(),
        opKey: `op:${conn.id}:${row.seq}:${op.object}`,
        eventSeq: row.seq,
        passId: row.pass_id,
        object: op.object,
        kind: op.kind,
        // The link is read when the op is sent: an earlier op of the lane may create it first.
        externalId: op.externalId ?? null,
        fields: op.fields,
      });
    }
  }
  const last = rows[rows.length - 1]?.seq ?? cursor;
  const knownNext = await firstSeqAfter(db, conn.orgId, last);
  try {
    const moved = await commitFeed(
      db,
      { orgId: conn.orgId, connectionId: conn.id },
      { from: cursor, to: last, knownNext },
      ops,
      now,
    );
    return moved ? ops.length : 0;
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') return 0;
    throw error;
  }
}

/**
 * D1 queries the feed step may spend per minute (ops get 250; the minute cron's ~30 hooks share
 * 1,000), and the most one target needs: connection, gap check, feed read, secrets, links, commit.
 */
export const FEED_QUERY_SHARE = 100;
export const FEED_TARGET_QUERIES = 14;

/** Minute step: every enabled outbound cursor with news takes one batch. One failing connection does not stop the rest. */
export async function runFeeds(ctx: ServiceContext): Promise<void> {
  const counter = countQueries(ctx.env);
  const tickCtx: ServiceContext = { ...ctx, env: counter.env };
  for (const target of await listFeedTargets(tickCtx.env.DB, TARGETS_PER_TICK)) {
    if (counter.count() + FEED_TARGET_QUERIES > FEED_QUERY_SHARE) {
      ctx.log.info('connection.feed_query_share', { queries: counter.count() });
      return;
    }
    try {
      await runFeed(tickCtx, target);
    } catch (error) {
      ctx.log.error('connection.feed_failed', {
        code: 'CONNECTION_FEED_FAILED',
        connectionId: target.connection_id,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
}
