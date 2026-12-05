import { bumpIfStmt, claim } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';

/** Overrides and Mark-as-outs one device or person makes in an hour (SA §20.12). */
export const OVERRIDE_CAP = 120;
const HOUR = 3_600_000;

/** The counter and hour a reservation took, so the refund hits the same one across an hour boundary. */
export interface OverrideSlot {
  orgId: string;
  key: string;
  window: number;
}

export interface CapActor {
  orgId: string;
  actorKey: string;
  actor: { type: 'scanner' | 'user'; id: string };
}

const windowOf = (ctx: ServiceContext) => {
  const now = ctx.clock.now();
  return { now, window: now - (now % HOUR) };
};

const under = (key: string, window: number) => ({
  sql: 'COALESCE((SELECT count FROM counters WHERE key=? AND window_start=?),0) < ?',
  params: [key, window, OVERRIDE_CAP],
});

/**
 * Takes one slot of the hour's cap in a single statement, so the check and the count cannot be split by a
 * concurrent override. Refuses with 429 when the cap is spent, and audits the first refusal of the hour once.
 * Give the slot back with `refundOverride` when the action did not commit.
 */
export async function reserveOverride(ctx: ServiceContext, a: CapActor): Promise<OverrideSlot> {
  const { now, window } = windowOf(ctx);
  const key = `scan:ovr:${a.actorKey}`;
  if (await bumpIfStmt(ctx.env.DB, key, window, under(key, window)).first())
    return { orgId: a.orgId, key, window };
  if (await claim(ctx.env.DB, `scan:ovr:capped:${a.actorKey}`, window))
    await auditStmt(ctx.env.DB, ctx, {
      orgId: a.orgId,
      actorType: a.actor.type,
      actorId: a.actor.id,
      action: 'scan.overrides_capped',
      detail: { cap: OVERRIDE_CAP },
    }).run();
  throw new AppError('SCAN_TOO_MANY_OVERRIDES', 429, 'Too many overrides this hour. Wait a bit.', {
    headers: { 'retry-after': String(Math.ceil((window + HOUR - now) / 1000)) },
  });
}

/**
 * Returns a slot `reserveOverride` took, for an action that did not commit (a held answer, a replay, a failure).
 * Never throws: a failed refund is logged, so it cannot replace the error the caller is about to raise.
 */
export async function refundOverride(
  ctx: ServiceContext,
  slot: OverrideSlot | undefined,
): Promise<void> {
  if (!slot) return;
  try {
    await bumpIfStmt(
      ctx.env.DB,
      slot.key,
      slot.window,
      {
        sql: 'EXISTS (SELECT 1 FROM counters WHERE key=? AND window_start=? AND count>0)',
        params: [slot.key, slot.window],
      },
      -1,
    ).run();
  } catch {
    ctx.log.error('scan.override.refund_failed', {
      orgId: slot.orgId,
      code: 'SCAN_OVERRIDE_REFUND_FAILED',
    });
  }
}
