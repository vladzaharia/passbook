import { connectors } from '../../connectors/registry.ts';
import type { AnyConnector, ConnectorErrorCode, WriteResult } from '../../connectors/types.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { MAX_ATTEMPTS, randomUnit, retryDelay } from '../webhooks/schedule.ts';
import { type Budget, closeProvider, MINUTE_MS, takeBudget, windowOf } from './ops-budget.ts';
import { type ConnectionRow, getConnection, patchConnection } from './repo.ts';
import { insertLink } from './repo-links.ts';
import { linkForObject, type OpRow } from './repo-ops.ts';
import { tombstoneLink } from './repo-ops-links.ts';
import {
  claimOp,
  deferConnection,
  laneHeads,
  markSettleFailed,
  SETTLE_FAILED,
  settleOp,
} from './repo-ops-queue.ts';
import { classify, type Prepared, prepare } from './runtime.ts';

/** Never retried: the payload or the setup is wrong, not the moment. */
const PERMANENT: ReadonlySet<string> = new Set<ConnectorErrorCode | 'INTERNAL'>([
  'INVALID_PAYLOAD',
  'CONFIG',
]);
/** The whole connection is stuck, so its other ops wait for the next tick too. */
const CONNECTION_WIDE: ReadonlySet<string> = new Set(['AUTH', 'FORBIDDEN', 'TIMEOUT']);

const CLAIM_HOLD_MS = 5 * MINUTE_MS;
/** How long a connection that cannot send (gone connector, hard failure) is left alone. */
const CONNECTION_HOLD_MS = 5 * MINUTE_MS;

type Outcome = 'done' | 'skip' | 'stuck';

/** What one tick keeps between ops: spent budgets and each connection's row and prepared context. */
interface Tick {
  budget: Budget;
  conns: Map<string, ConnectionRow | null>;
  prepared: Map<string, Prepared>;
}

/** The write went through: the link follows it. Never throws; a failure is logged and the op still settles. */
async function recordLink(
  ctx: ServiceContext,
  op: OpRow,
  result: WriteResult,
  own: boolean,
  now: number,
): Promise<boolean> {
  if (!op.pass_id) return true;
  try {
    if (result.status === 'ok' && op.kind === 'create') {
      if (!own) {
        await insertLink(
          ctx,
          { orgId: op.org_id },
          {
            id: ctx.ids.id(),
            org_id: op.org_id,
            connection_id: op.connection_id,
            object_type: op.object,
            external_id: result.externalId,
            local_id: op.pass_id,
            role: 'secondary',
            state: 'active',
            created_at: now,
            updated_at: now,
          },
        );
      }
    } else if (result.status === 'not_found' || op.kind === 'delete') {
      const gone = op.external_id ?? (result.status === 'ok' ? result.externalId : null);
      if (gone) {
        await tombstoneLink(ctx, {
          orgId: op.org_id,
          connectionId: op.connection_id,
          objectType: op.object,
          localId: op.pass_id,
          externalId: gone,
        });
      }
    }
    return true;
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') return true;
    ctx.log.error('connection.op_link_failed', {
      code: 'CONNECTION_OP_LINK_FAILED',
      connectionId: op.connection_id,
      object: op.object,
    });
    return false;
  }
}

/** The vendor call failed: settle for retry or death, and say how far the failure reaches. */
async function failOp(
  ctx: ServiceContext,
  op: OpRow,
  conn: ConnectionRow,
  def: AnyConnector,
  budget: Budget,
  attempt: number,
  error: unknown,
  now: number,
): Promise<Outcome> {
  const db = ctx.env.DB;
  const failure = classify(error);
  const permanent = failure.permanent === true || PERMANENT.has(failure.code);
  const delay = permanent ? null : retryDelay(attempt, randomUnit(), failure.retryAfterMs);
  const dead = delay === null || attempt >= MAX_ATTEMPTS;
  await settleOp(
    db,
    op,
    attempt,
    {
      state: dead ? 'dead' : 'pending',
      nextAt: now + (delay ?? 0),
      errorCode: failure.code,
    },
    now,
  );
  ctx.log.warn('connection.op_failed', {
    code: failure.code,
    connectionId: op.connection_id,
    object: op.object,
    attempt,
    dead,
  });
  if (failure.permanent === true && failure.code !== 'INVALID_PAYLOAD') {
    await stopConnection(ctx, conn, failure.code);
    return 'stuck';
  }
  if (failure.code === 'RATE_LIMITED') {
    await closeProvider(db, budget, def, now);
    const until = Math.max(windowOf(now) + MINUTE_MS, now + (failure.retryAfterMs ?? 0));
    await deferConnection(db, conn.id, until, now);
    return 'stuck';
  }
  if (CONNECTION_WIDE.has(failure.code)) {
    await deferConnection(db, conn.id, now + (delay ?? CONNECTION_HOLD_MS), now);
    return 'stuck';
  }
  return 'skip';
}

/** A permanent upstream error: nothing is sent until someone fixes the setup and turns it back on. */
async function stopConnection(ctx: ServiceContext, conn: ConnectionRow, code: string) {
  const now = ctx.clock.now();
  const stopped = await patchConnection(
    ctx,
    conn.id,
    { enabled: false, health: 'failing', lastErrorCode: code, lastErrorAt: now, updatedAt: now },
    { actor: { orgId: conn.orgId }, enabled: true },
  );
  ctx.log.error('connection.op_stopped', {
    code: 'CONNECTION_OP_PERMANENT',
    connectionId: conn.id,
    upstream: code,
    stopped: stopped === 1,
  });
}

/** One op: budget, claim, write, bookkeeping, settle. 'stuck' means the connection is not tried again this tick. */
async function dispatch(ctx: ServiceContext, op: OpRow, tick: Tick): Promise<Outcome> {
  const { budget } = tick;
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  let conn = tick.conns.get(op.connection_id);
  if (conn === undefined) {
    conn = await getConnection(db, op.connection_id);
    tick.conns.set(op.connection_id, conn);
  }
  const def = conn ? connectors.get(conn.connectorType) : undefined;
  if (!conn?.enabled || !def?.write) {
    await deferConnection(db, op.connection_id, now + CONNECTION_HOLD_MS, now);
    return 'stuck';
  }
  const spent = await takeBudget(db, budget, conn, def, now);
  if (spent) {
    await deferConnection(db, conn.id, windowOf(now) + MINUTE_MS, now);
    return 'stuck';
  }
  // Claimed before the vendor write: an overlapping tick cannot send the same attempt twice.
  if (!(await claimOp(db, op, now, CLAIM_HOLD_MS))) return 'skip';
  if (op.last_error_code === SETTLE_FAILED) return confirmSent(ctx, op, op.attempts + 1, now);

  const attempt = op.attempts + 1;
  let result: WriteResult;
  let own = false;
  try {
    const link = op.pass_id
      ? await linkForObject(db, op.org_id, op.connection_id, op.pass_id, op.object)
      : null;
    own = link !== null;
    let prepared = tick.prepared.get(conn.id);
    if (!prepared) {
      prepared = await prepare(ctx, conn);
      tick.prepared.set(conn.id, prepared);
    }
    const { cc } = prepared;
    result = await def.write(cc, {
      object: op.object,
      kind: op.kind,
      ...(link?.external_id || op.external_id
        ? { externalId: link?.external_id ?? (op.external_id as string) }
        : {}),
      fields: JSON.parse(op.fields),
      opId: op.op_key,
      attempt,
    });
  } catch (error) {
    return failOp(ctx, op, conn, def, budget, attempt, error, now);
  }
  // Past this point the vendor has the write: nothing below may send it again.
  const linked = await recordLink(ctx, op, result, own, now);
  const settled = { state: 'done', nextAt: now, errorCode: linked ? null : 'LINK_FAILED' } as const;
  try {
    await settleOp(db, op, attempt, settled, now);
  } catch {
    try {
      await settleOp(db, op, attempt, settled, now);
    } catch {
      ctx.log.error('connection.op_settle_failed', {
        code: 'CONNECTION_OP_SETTLE_FAILED',
        connectionId: op.connection_id,
        object: op.object,
      });
      await markUnsettled(ctx, op, attempt, now);
    }
  }
  return 'done';
}

/** The settle failed twice: the next claim sees the mark instead of sending the write again. */
async function markUnsettled(ctx: ServiceContext, op: OpRow, attempt: number, now: number) {
  try {
    await markSettleFailed(ctx.env.DB, op, attempt, now);
  } catch {
    ctx.log.error('connection.op_settle_mark_failed', {
      code: 'CONNECTION_OP_SETTLE_MARK_FAILED',
      connectionId: op.connection_id,
      object: op.object,
    });
  }
}

/**
 * A marked op was written upstream and only its settle was lost. The connector port has no read to
 * confirm that and its `opId` is a vendor field at best, so the op is closed without a second write.
 */
async function confirmSent(
  ctx: ServiceContext,
  op: OpRow,
  attempt: number,
  now: number,
): Promise<Outcome> {
  ctx.log.warn('connection.op_settle_unconfirmed', {
    code: 'CONNECTION_OP_SETTLE_UNCONFIRMED',
    connectionId: op.connection_id,
    object: op.object,
  });
  await settleOp(ctx.env.DB, op, attempt, { state: 'done', nextAt: now, errorCode: null }, now);
  return 'done';
}

/** Rounds per tick: a lane's next op becomes the head once the one before it is done. */
const ROUNDS = 5;
const OPS_PER_ROUND = 100;
/** Lanes of one connection looked at per round, so one connection cannot fill the round. */
const LANES_PER_CONNECTION = 20;
/**
 * D1 queries this step may spend per minute. The minute cron's ~30 hooks share one 1,000-query
 * invocation, so ops get 250 and the feed step 100; the rest is left to the other hooks.
 */
export const OPS_QUERY_SHARE = 250;
/** Worst case for one dispatch: two counters, claim, link read, bookkeeping, settle, failure paths. */
export const OP_QUERY_RESERVE = 12;

/**
 * Minute step: sends due ops, lowest event first within each lane. A lane waits behind its own
 * unfinished older op. Over-budget and failing connections are pushed back, so they never fill a round.
 */
export async function runOps(ctx: ServiceContext): Promise<void> {
  const counter = countQueries(ctx.env);
  const tickCtx: ServiceContext = { ...ctx, env: counter.env };
  const tick: Tick = { budget: new Map(), conns: new Map(), prepared: new Map() };
  const stuck = new Set<string>();
  for (let round = 0; round < ROUNDS; round++) {
    let progress = 0;
    for (const op of await laneHeads(
      tickCtx.env.DB,
      ctx.clock.now(),
      OPS_PER_ROUND,
      LANES_PER_CONNECTION,
    )) {
      if (stuck.has(op.connection_id)) continue;
      if (counter.count() + OP_QUERY_RESERVE > OPS_QUERY_SHARE) {
        ctx.log.info('connection.ops_query_share', { queries: counter.count() });
        return;
      }
      try {
        const outcome = await dispatch(tickCtx, op, tick);
        if (outcome === 'stuck') {
          stuck.add(op.connection_id);
          progress += 1;
        } else if (outcome === 'done') progress += 1;
      } catch (error) {
        stuck.add(op.connection_id);
        ctx.log.error('connection.op_dispatch_failed', {
          code: 'CONNECTION_OP_DISPATCH_FAILED',
          connectionId: op.connection_id,
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
    if (progress === 0) return;
  }
}
