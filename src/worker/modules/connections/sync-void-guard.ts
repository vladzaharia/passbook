import type { UpstreamRecord } from '../../connectors/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { effectiveOnMissing } from './on-missing-policy.ts';
import type { ConnectionRow } from './repo.ts';
import { listPassesByRefs } from './repo-passes.ts';
import {
  countLinkedLive,
  countRecentConnectionVoids,
  getVoidHold,
  putVoidHold,
} from './repo-void-hold.ts';
import type { Failure } from './runtime.ts';
import { matchesVoidWhen } from './void-when.ts';

/** A window of voids is held when it passes both: more than this many passes ... */
export const VOID_HOLD_MIN_PASSES = 50;
/** ... and more than this share of the connection's live passes. */
export const VOID_HOLD_MIN_SHARE = 0.2;
export const VOID_WINDOW_MS = 60 * 60_000;
/** How long voids run unchecked after an admin confirms a hold. */
export const VOID_CONFIRM_MS = 60 * 60_000;

export const VOID_HOLD_FAILURE: Failure = {
  code: 'CONNECTION_VOID_HOLD',
  httpStatus: null,
  retryAfterMs: null,
};

/**
 * Held when the voids of the last hour plus `pending` more pass the thresholds and no admin
 * confirmation is open. Writes the hold, one audit row and an error log; returns the failure that
 * ends the run, or null to carry on.
 */
export async function voidHoldFailure(
  sctx: ServiceContext,
  conn: ConnectionRow,
  pending: number,
): Promise<Failure | null> {
  const db = sctx.env.DB;
  const now = sctx.clock.now();
  const recent = await countRecentConnectionVoids(db, conn.orgId, conn.id, now - VOID_WINDOW_MS);
  const planned = recent + pending;
  if (planned <= VOID_HOLD_MIN_PASSES) return null;
  const existing = await getVoidHold(db, conn.orgId, conn.id);
  if (existing?.confirmedUntil != null && existing.confirmedUntil > now) return null;
  const live = await countLinkedLive(db, conn.orgId, conn.id);
  if (planned <= (live + recent) * VOID_HOLD_MIN_SHARE) return null;
  await putVoidHold(db, conn.orgId, conn.id, { now, planned, live });
  if (!existing || existing.confirmedUntil !== null) {
    sctx.log.error('connection.void_hold', {
      connectionId: conn.id,
      orgId: conn.orgId,
      code: 'CONNECTION_VOID_HOLD',
    });
    await recordAudit(sctx, {
      orgId: conn.orgId,
      actorType: 'connection',
      actorId: conn.id,
      action: 'connection.void_hold',
      targetType: 'connection',
      targetId: conn.id,
      detail: { code: 'CONNECTION_VOID_HOLD', planned, live },
    });
  }
  return VOID_HOLD_FAILURE;
}

/**
 * The guard for one batch of changes: refs the policy voids (deleted with onMissing void, or a
 * record matching voidWhen) count when they are bound to a live pass.
 */
export async function applyVoidHold(
  sctx: ServiceContext,
  conn: ConnectionRow,
  changes: readonly {
    ref: string;
    deleted?: boolean;
    missing?: boolean;
    record?: UpstreamRecord | undefined;
  }[],
  /** Refs still to be reported missing, when the connector counts them past this page. */
  missingTotal?: number,
): Promise<Failure | null> {
  const onMissing = effectiveOnMissing(conn);
  if (onMissing !== 'void' && conn.voidWhen.length === 0) return null;
  const refs = changes
    .filter(
      (c) =>
        (onMissing === 'void' && (c.deleted || c.missing)) ||
        (!c.deleted && !c.missing && c.record && matchesVoidWhen(conn.voidWhen, c.record)),
    )
    .map((c) => c.ref);
  const live = refs.length ? await listPassesByRefs(sctx.env.DB, conn.orgId, conn.id, refs) : null;
  return voidHoldFailure(
    sctx,
    conn,
    Math.max(live ? live.size : 0, conn.onMissing === 'void' ? (missingTotal ?? 0) : 0),
  );
}
