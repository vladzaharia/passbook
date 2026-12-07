import { loadKekRing } from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import type { Candidate } from './repo-lookup.ts';
import { raiseMark, rollingRowOf, rollingSeedCheck } from './repo-rolling-marks.ts';
import type { RollingDoorRead } from './resolve-candidates.ts';
import { type RollingParsed, verifyAgainstRow, verifyRollingRead } from './rolling-verify.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

/** The candidates a rolling read leaves, and whether its value held. `stale` keeps the handle's candidates to judge the set. */
export interface DoorRolling {
  candidates: Candidate[] | null;
  live: 'verified' | 'stale';
}

/**
 * A door read of a rolling code (`access` purpose, any channel): its pass verified against the sealed row read
 * in the claim's own batch, or no candidate. A verified read raises the channel's mark in one fenced
 * statement, so the same step no longer signs a badge in or approves anything (D12). `mark: false` (preview) skips it.
 */
export async function verifyDoorRolling(
  ctx: ServiceContext,
  actor: ScanActor,
  door: RollingDoorRead,
  results: readonly D1Result[],
  candidates: Candidate[] | null,
  options: { mark?: boolean } = {},
): Promise<DoorRolling> {
  if (!candidates) return { candidates, live: 'verified' };
  const row = rollingRowOf(results[door.rowIndex], actor.orgId);
  if (!row) return { candidates: [], live: 'verified' };
  const ring = await loadKekRing(ctx.env);
  const verdict = await verifyAgainstRow(
    ctx.env,
    ring,
    row,
    door.read,
    'access',
    actor.gateAt ?? ctx.clock.now(),
  );
  // The handle has a row but the value does not hold: the door says expired, never which pass it was.
  if (!verdict.ok) return { candidates, live: 'stale' };
  // The preview (`/resolve`) verifies the same row but changes nothing: no mark is raised.
  if (options.mark === false)
    return { candidates: candidates.filter((c) => c.pass.id === verdict.passId), live: 'verified' };
  try {
    const g = scanWriteGrant(ctx, actor, {
      purpose: 'org_mode.scan.rolling_mark',
      now: ctx.clock.now(),
      tables: ['pass_rolling_marks'],
      checks: [rollingSeedCheck(verdict.passId, verdict.handleRef)],
    });
    raiseMark(g, verdict.passId, verdict.channel, verdict.step);
    await g.commit();
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.info('scan.rolling_refused', { orgId: actor.orgId, code: error.code });
    return { candidates: [], live: 'verified' };
  }
  return { candidates: candidates.filter((c) => c.pass.id === verdict.passId), live: 'verified' };
}

/** A queued rolling read at sync: does its value hold at the time the door read it (D14)? No mark is raised here. */
export async function rollingHoldsAt(
  ctx: ServiceContext,
  actor: ScanActor,
  read: RollingParsed,
  at: number,
): Promise<boolean> {
  const verdict = await verifyRollingRead(
    ctx,
    { orgId: actor.orgId, mode: actor.mode },
    read,
    'access',
    at,
  );
  return verdict.ok;
}
