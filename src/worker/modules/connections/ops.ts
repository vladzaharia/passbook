import { connectors } from '../../connectors/registry.ts';
import type { ConnectorErrorCode } from '../../connectors/types.ts';
import { bump } from '../../platform/counters.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { MAX_ATTEMPTS, randomUnit, retryDelay } from '../webhooks/schedule.ts';
import { getConnection } from './repo.ts';
import { insertLink } from './repo-links.ts';
import { laneHeads, linkForObject, type OpRow, settleOp } from './repo-ops.ts';
import { tombstoneLink } from './repo-ops-links.ts';
import { classify, prepare } from './runtime.ts';

const MINUTE_MS = 60_000;
const OPS_PER_TICK = 200;
/** Never retried: the payload or the setup is wrong, not the moment. */
const PERMANENT: ReadonlySet<string> = new Set<ConnectorErrorCode | 'INTERNAL'>([
  'INVALID_PAYLOAD',
  'CONFIG',
]);
/** The whole connection is stuck, so its other ops wait for the next tick too. */
const CONNECTION_WIDE: ReadonlySet<string> = new Set(['AUTH', 'FORBIDDEN', 'TIMEOUT']);

/** One op: budget, write, settle. 'stuck' means the connection is not tried again this tick. */
async function dispatch(
  ctx: ServiceContext,
  op: OpRow,
  budget: Map<string, boolean>,
): Promise<'done' | 'skip' | 'stuck'> {
  const db = ctx.env.DB;
  const conn = await getConnection(db, op.connection_id);
  const def = conn ? connectors.get(conn.connectorType) : undefined;
  if (!conn?.enabled || !def?.write) return 'stuck';
  const now = ctx.clock.now();
  const rateClass = def.rateClass ?? def.type;
  const cap = conn.requestsPerMinute ?? def.defaults.requestsPerMinute;
  let open = budget.get(rateClass);
  if (open === undefined) open = true;
  if (open) {
    const used = await bump(db, `cx:${rateClass}`, Math.floor(now / MINUTE_MS) * MINUTE_MS, 1);
    open = used <= cap;
    budget.set(rateClass, open);
  }
  if (!open) return 'skip';

  const attempt = op.attempts + 1;
  try {
    const { cc } = await prepare(ctx, conn);
    const result = await def.write(cc, {
      object: op.object,
      kind: op.kind,
      ...(op.external_id ? { externalId: op.external_id } : {}),
      fields: JSON.parse(op.fields),
      opId: op.op_key,
      attempt,
    });
    if (op.pass_id) {
      if (result.status === 'ok' && op.kind === 'create') {
        try {
          if (!(await linkForObject(db, op.connection_id, op.pass_id, op.object))) {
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
        } catch (error) {
          if (classifyD1Error(error)?.kind !== 'unique') throw error;
        }
      } else if (result.status === 'not_found' || op.kind === 'delete') {
        const gone = op.external_id ?? (result.status === 'ok' ? result.externalId : null);
        if (gone) {
          await tombstoneLink(ctx, {
            orgId: op.org_id,
            connectionId: op.connection_id,
            localId: op.pass_id,
            externalId: gone,
          });
        }
      }
    }
    await settleOp(db, op, { state: 'done', nextAt: now, errorCode: null, attempts: attempt }, now);
    return 'done';
  } catch (error) {
    const failure = classify(error);
    const delay = PERMANENT.has(failure.code)
      ? null
      : retryDelay(attempt, randomUnit(), failure.retryAfterMs);
    const dead = delay === null || attempt >= MAX_ATTEMPTS;
    await settleOp(
      db,
      op,
      {
        state: dead ? 'dead' : 'pending',
        nextAt: now + (delay ?? 0),
        errorCode: failure.code,
        attempts: attempt,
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
    return CONNECTION_WIDE.has(failure.code) ? 'stuck' : 'skip';
  }
}

/** Rounds per tick: a lane's next op becomes the head once the one before it is done. */
const ROUNDS = 5;

/**
 * Minute step: sends due ops, lowest event first within each lane. A lane waits behind its own
 * unfinished older op. The per-provider budget (`cx:{rateClass}`) leaves over-budget ops queued.
 */
export async function runOps(ctx: ServiceContext): Promise<void> {
  const budget = new Map<string, boolean>();
  const stuck = new Set<string>();
  for (let round = 0; round < ROUNDS; round++) {
    let done = 0;
    for (const op of await laneHeads(ctx.env.DB, ctx.clock.now(), OPS_PER_TICK)) {
      if (stuck.has(op.connection_id)) continue;
      const outcome = await dispatch(ctx, op, budget);
      if (outcome === 'stuck') stuck.add(op.connection_id);
      else if (outcome === 'done') done += 1;
    }
    if (done === 0) return;
  }
}
