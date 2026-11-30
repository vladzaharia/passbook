import type { AnyConnector, ConnectorErrorCode } from '../../connectors/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { MAX_ATTEMPTS, randomUnit, retryDelay } from '../webhooks/schedule.ts';
import { type Budget, closeProvider, MINUTE_MS, windowOf } from './ops-budget.ts';
import { type ConnectionRow, patchConnection } from './repo.ts';
import type { OpRow, OpState } from './repo-ops.ts';
import { deferConnection, releaseOp, settleOp } from './repo-ops-queue.ts';
import { classify } from './runtime.ts';

export type Outcome = 'done' | 'skip' | 'stuck';

/** What one tick did for one connection; it settles onto the tick's run row. */
export interface OpTally {
  orgId: string;
  sent: number;
  failed: number;
  dead: number;
}

/** Never retried: the payload or the setup is wrong, not the moment. */
const PERMANENT: ReadonlySet<string> = new Set<ConnectorErrorCode | 'INTERNAL'>([
  'INVALID_PAYLOAD',
  'CONFIG',
]);
/** The whole connection is stuck, so its other ops wait for the next tick too. */
const CONNECTION_WIDE: ReadonlySet<string> = new Set(['AUTH', 'FORBIDDEN', 'TIMEOUT']);

/** How long a connection that cannot send (gone connector, hard failure) is left alone. */
export const CONNECTION_HOLD_MS = 5 * MINUTE_MS;

/** A settle or release found the op moved meanwhile: said, never silent. */
export function logLost(ctx: ServiceContext, op: OpRow): void {
  ctx.log.error('connection.op_settle_lost', {
    code: 'CONNECTION_OP_SETTLE_LOST',
    connectionId: op.connection_id,
    object: op.object,
  });
}

/** Settles a claimed op and logs when it had moved meanwhile. */
export async function settleLogged(
  ctx: ServiceContext,
  op: OpRow,
  attempt: number,
  to: { state: OpState; nextAt: number; errorCode: string | null },
  now: number,
): Promise<boolean> {
  const settled = await settleOp(ctx.env.DB, op, attempt, to, now);
  if (!settled) logLost(ctx, op);
  return settled;
}

/** The vendor call failed: settle for retry or death, and say how far the failure reaches. */
export async function failOp(
  ctx: ServiceContext,
  op: OpRow,
  conn: ConnectionRow,
  def: AnyConnector,
  budget: Budget,
  attempt: number,
  error: unknown,
  now: number,
  /** The error came from `def.write`, not from setup (`prepare`, links). */
  fromWrite: boolean,
  tally: OpTally,
): Promise<Outcome> {
  const db = ctx.env.DB;
  const failure = classify(error);
  const permanent = failure.permanent === true || PERMANENT.has(failure.code);
  // A setup failure stops the connection: its op stays pending, no attempt spent, for the turn-on.
  // The same record-level failure on the op that stopped it is the op's own: it dies instead of stopping again.
  // Setup and connection-wide failures keep stopping the connection and leave the op pending.
  const repeat =
    permanent &&
    fromWrite &&
    failure.code !== 'CONFIG' &&
    !CONNECTION_WIDE.has(failure.code) &&
    op.last_error_code === failure.code;
  const stops = permanent && failure.code !== 'INVALID_PAYLOAD' && !repeat;
  const delay = permanent ? null : retryDelay(attempt, randomUnit(), failure.retryAfterMs);
  // The one dead-letter rule: a record-level repeat, an error that never retries, or the ninth attempt.
  const dead = !stops && (repeat || delay === null || attempt >= MAX_ATTEMPTS);
  if (dead) tally.dead++;
  else tally.failed++;
  if (stops) {
    const released = await releaseOp(
      db,
      op,
      attempt,
      { nextAt: now, errorCode: failure.code },
      now,
    );
    if (!released) logLost(ctx, op);
  } else {
    await settleLogged(
      ctx,
      op,
      attempt,
      { state: dead ? 'dead' : 'pending', nextAt: now + (delay ?? 0), errorCode: failure.code },
      now,
    );
  }
  ctx.log.warn('connection.op_failed', {
    code: failure.code,
    connectionId: op.connection_id,
    object: op.object,
    attempt,
    dead,
  });
  if (repeat && dead) {
    ctx.log.error('connection.op_dead_repeat', {
      code: 'CONNECTION_OP_PERMANENT_REPEAT',
      connectionId: op.connection_id,
      object: op.object,
      upstream: failure.code,
    });
  }
  if (stops) {
    await stopConnection(ctx, conn, failure.code);
    return 'stuck';
  }
  if (failure.code === 'RATE_LIMITED') {
    await closeProvider(db, budget, def, now);
    const until = Math.max(windowOf(now) + MINUTE_MS, now + (failure.retryAfterMs ?? 0));
    await deferConnection(db, conn.orgId, conn.id, until, now);
    return 'stuck';
  }
  if (CONNECTION_WIDE.has(failure.code)) {
    await deferConnection(db, conn.orgId, conn.id, now + (delay ?? CONNECTION_HOLD_MS), now);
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
