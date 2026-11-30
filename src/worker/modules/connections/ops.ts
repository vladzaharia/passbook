import { connectors } from '../../connectors/registry.ts';
import { ConnectorError, type WriteResult } from '../../connectors/types.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { SafeFetch } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { abortable } from './files-port.ts';
import { type Budget, MINUTE_MS, takeBudget, windowOf } from './ops-budget.ts';
import {
  CONNECTION_HOLD_MS,
  failOp,
  logLost,
  type OpTally,
  type Outcome,
  settleLogged,
} from './ops-fail.ts';
import { OP_RUN_QUERIES, recordOpRuns, tallyOf } from './ops-run.ts';
import { type ConnectionRow, getConnection } from './repo.ts';
import { insertLink } from './repo-links.ts';
import { linkForObject, type OpRow } from './repo-ops.ts';
import { tombstoneLink } from './repo-ops-links.ts';
import {
  claimOp,
  deferConnection,
  laneHeads,
  laneNext,
  markSettleFailed,
  releaseOp,
  SETTLE_FAILED,
} from './repo-ops-queue.ts';
import { type Prepared, prepare } from './runtime.ts';

const CLAIM_HOLD_MS = 5 * MINUTE_MS;
/** A write is aborted before its claim lapses, so a second tick can never send it while it is in flight. */
export const WRITE_TIMEOUT_MS = CLAIM_HOLD_MS - 30_000;

/** What one tick keeps between ops: spent budgets and each connection's row and prepared context. */
interface Tick {
  budget: Budget;
  conns: Map<string, ConnectionRow | null>;
  prepared: Map<string, Prepared>;
  tally: Map<string, OpTally>;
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
    await deferConnection(db, op.org_id, op.connection_id, now + CONNECTION_HOLD_MS, now);
    return 'stuck';
  }
  // Claimed before the vendor write: an overlapping tick cannot send the same attempt twice.
  if (!(await claimOp(db, op, now, CLAIM_HOLD_MS))) return 'skip';
  const attempt = op.attempts + 1;
  if (op.last_error_code === SETTLE_FAILED) return confirmSent(ctx, op, attempt, now);
  // Only a claimed op takes budget; one over budget gives its claim back, unsent and unspent.
  let over: Awaited<ReturnType<typeof takeBudget>>;
  try {
    over = await takeBudget(db, budget, conn, def, now);
  } catch {
    ctx.log.error('connection.op_budget_failed', {
      code: 'CONNECTION_OP_BUDGET_FAILED',
      connectionId: op.connection_id,
      object: op.object,
    });
    try {
      if (!(await releaseOp(db, op, attempt, { nextAt: now, errorCode: op.last_error_code }, now)))
        logLost(ctx, op);
    } catch {
      // Still claimed: the hold ends on its own and the op is reclaimed.
      ctx.log.error('connection.op_release_failed', {
        code: 'CONNECTION_OP_RELEASE_FAILED',
        connectionId: op.connection_id,
        object: op.object,
      });
    }
    return 'stuck';
  }
  if (over) {
    const nextAt = windowOf(now) + MINUTE_MS;
    if (!(await releaseOp(db, op, attempt, { nextAt, errorCode: op.last_error_code }, now)))
      logLost(ctx, op);
    await deferConnection(db, op.org_id, conn.id, nextAt, now);
    return 'stuck';
  }
  const tally = tallyOf(tick.tally, conn.id, conn.orgId);
  const signal = AbortSignal.timeout(WRITE_TIMEOUT_MS);
  let result: WriteResult;
  let own = false;
  let writing = false;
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
    const { cc: base } = prepared;
    // The deadline reaches the connector's own fetch too, and a write that ignores it is still cut off.
    const bound = AbortSignal.any([base.signal, signal]);
    const cc = base.files ? { ...base, files: abortable(base.files, bound) } : base;
    const fetch: SafeFetch = (url, init = {}) =>
      cc.fetch(url, {
        ...init,
        signal: init.signal ? AbortSignal.any([init.signal, bound]) : bound,
      });
    writing = true;
    result = await untilAborted(
      def.write(
        { ...cc, fetch, signal: bound },
        {
          object: op.object,
          kind: op.kind,
          ...(link?.external_id || op.external_id
            ? { externalId: link?.external_id ?? (op.external_id as string) }
            : {}),
          fields: JSON.parse(op.fields),
          opId: op.op_key,
          attempt,
        },
      ),
      signal,
    );
  } catch (error) {
    // Cut off at the claim deadline: a timeout whatever the connector or safe-fetch made of it.
    const cause = signal.aborted ? new ConnectorError('TIMEOUT') : error;
    return failOp(ctx, op, conn, def, budget, attempt, cause, now, writing, tally);
  }
  // Past this point the vendor has the write: nothing below may send it again.
  const linked = await recordLink(ctx, op, result, own, now);
  const settled = { state: 'done', nextAt: now, errorCode: linked ? null : 'LINK_FAILED' } as const;
  try {
    await settleLogged(ctx, op, attempt, settled, now);
  } catch {
    try {
      await settleLogged(ctx, op, attempt, settled, now);
    } catch {
      ctx.log.error('connection.op_settle_failed', {
        code: 'CONNECTION_OP_SETTLE_FAILED',
        connectionId: op.connection_id,
        object: op.object,
      });
      await markUnsettled(ctx, op, attempt, now);
    }
  }
  tally.sent++;
  return 'done';
}

/** Rejects as soon as `signal` aborts, even when the write ignores it; the late answer is dropped. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  work.catch(() => undefined);
  if (signal.aborted) return Promise.reject(new ConnectorError('TIMEOUT'));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new ConnectorError('TIMEOUT'));
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** The settle failed twice: the next claim sees the mark instead of sending the write again. */
async function markUnsettled(ctx: ServiceContext, op: OpRow, attempt: number, now: number) {
  try {
    const { changes } = await markSettleFailed(ctx.env.DB, op, attempt, now);
    if (changes !== 1) {
      ctx.log.warn('connection.op_settle_mark_lost', {
        code: 'CONNECTION_OP_SETTLE_MARK_LOST',
        connectionId: op.connection_id,
        object: op.object,
      });
    }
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
  await settleLogged(ctx, op, attempt, { state: 'done', nextAt: now, errorCode: null }, now);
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
/** One dispatch, measured worst case 13: three credential reads, a settle that fails twice, the mark. Held by tests; each connection adds OP_RUN_QUERIES. */
export const OP_QUERY_RESERVE = 13;

/**
 * Minute step: sends due ops, lowest event first within each lane. A lane waits behind its own
 * unfinished older op. Over-budget and failing connections are pushed back, so they never fill a round.
 */
export async function runOps(ctx: ServiceContext): Promise<void> {
  const counter = countQueries(ctx.env);
  const tickCtx: ServiceContext = { ...ctx, env: counter.env };
  const tick: Tick = { budget: new Map(), conns: new Map(), prepared: new Map(), tally: new Map() };
  const share = (connectionId?: string): boolean => {
    const runs = tick.tally.size + (connectionId && !tick.tally.has(connectionId) ? 1 : 0);
    if (counter.count() + OP_QUERY_RESERVE + runs * OP_RUN_QUERIES <= OPS_QUERY_SHARE) return true;
    ctx.log.info('connection.ops_query_share', { queries: counter.count() });
    return false;
  };
  if (!share()) return;
  try {
    await tickRounds(ctx, tickCtx, tick, share);
  } finally {
    await recordOpRuns(ctx, tick.tally);
  }
}

async function tickRounds(
  ctx: ServiceContext,
  tickCtx: ServiceContext,
  tick: Tick,
  share: (connectionId?: string) => boolean,
) {
  const stuck = new Set<string>();
  let heads = await laneHeads(tickCtx.env.DB, ctx.clock.now(), OPS_PER_ROUND, LANES_PER_CONNECTION);
  for (let round = 0; round < ROUNDS && heads.length > 0; round++) {
    const following: OpRow[] = [];
    for (const op of heads) {
      if (stuck.has(op.connection_id)) continue;
      if (!share(op.connection_id)) return;
      try {
        const outcome = await dispatch(tickCtx, op, tick);
        if (outcome === 'stuck') stuck.add(op.connection_id);
        else if (outcome === 'done') {
          const next = await laneNext(tickCtx.env.DB, op, ctx.clock.now());
          if (next) following.push(next);
        }
      } catch (error) {
        stuck.add(op.connection_id);
        ctx.log.error('connection.op_dispatch_failed', {
          code: 'CONNECTION_OP_DISPATCH_FAILED',
          connectionId: op.connection_id,
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
    heads = following;
  }
}
