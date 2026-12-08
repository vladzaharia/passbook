import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { dispatchSafely } from '../delivery/issuance-intent.ts';
import { publishPass } from '../passes/publish.ts';
import { planGuestRotation } from './guest-rotate.ts';
import { replaceGuestRow, retireGuestRow } from './repo-guest.ts';
import { type ResetGuestCandidate, readResetGuestPage } from './repo-reset-guest.ts';
import { isQuadCollision } from './service.ts';

/** A reset's guest phase has its own cursor in the run's `cursor` column: this prefix, then the last pass id. It sorts after every pass id. */
export const GUEST_CURSOR = 'g:';
export const GUEST_PAGE = 10;

const errorCode = (error: unknown): string =>
  error instanceof AppError ? error.code : isQuadCollision(error) ? 'quad_collision' : 'internal';

/**
 * One page of the reset's guest phase: each pass's live guest code that the run has not moved goes to the next
 * generation (or is revoked when no code is free), and the pass is republished. A swap that fails is planned and
 * tried once more; if it still fails the old code is revoked, so a reset never leaves an old guest code live.
 * A pass counts as failed only when even that revoke or its republish fails. A pass the run already moved (a page
 * that stopped midway) is only republished. Returns the passes read, the failures and the last pass id.
 */
export async function resetGuestPage(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  startedAt: number,
  after: string,
): Promise<{ rows: number; failed: number; last: string | null }> {
  const rows = await readResetGuestPage(ctx.env.DB, orgId, mode, startedAt, after, GUEST_PAGE);
  let failed = 0;
  let changed = 0;
  for (const row of rows) {
    const outcome = await moveOne(ctx, orgId, mode, row, startedAt);
    if (outcome === 'failed') {
      failed += 1;
      continue;
    }
    if (outcome === 'lost') continue;
    if (!(await republish(ctx, orgId, mode, row.passId))) {
      failed += 1;
      continue;
    }
    if (outcome === 'moved') changed += 1;
  }
  if (changed > 0) await dispatchSafely(ctx);
  return { rows: rows.length, failed, last: rows.at(-1)?.passId ?? null };
}

/**
 * moved: this call changed the code; gone: the run (or a revoke) already had, the pass only needs its republish;
 * lost: another change got there first and republishes itself; failed: the old code could not even be revoked.
 */
type Outcome = 'moved' | 'gone' | 'lost' | 'failed';

async function moveOne(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  row: ResetGuestCandidate,
  startedAt: number,
): Promise<Outcome> {
  const oldId = row.oldId;
  if (oldId === null) return 'gone';
  try {
    if (await swapOnce(ctx, orgId, mode, row.passId, oldId, startedAt)) return 'moved';
  } catch (retried) {
    ctx.log.info('quad.reset_pass_retry', { passId: row.passId, code: errorCode(retried) });
    try {
      if (await swapOnce(ctx, orgId, mode, row.passId, oldId, startedAt)) return 'moved';
    } catch (error) {
      ctx.log.warn('quad.reset_pass_failed', { orgId, passId: row.passId, code: errorCode(error) });
    }
  }
  // No swap: retire the old row by id. A no-op when another change already replaced it; otherwise (its window moved
  // under the swap, or the swap kept failing) it stops the old code, so a reset never leaves one live.
  try {
    const g = resetGrant(ctx, orgId, mode, row.passId);
    retireGuestRow(g, oldId, Math.max(ctx.clock.now(), startedAt + 1));
    if (!(await g.commit())[0]?.meta.changes) return 'lost';
    // Revoked, not renewed: the pass has no guest code until it is issued one again.
    ctx.log.info('quad.reset_guest_revoked', { orgId, passId: row.passId });
    return 'moved';
  } catch (error) {
    ctx.log.warn('quad.reset_retire_failed', { orgId, passId: row.passId, code: errorCode(error) });
    return 'failed';
  }
}

const resetGrant = (ctx: ServiceContext, orgId: string, mode: Mode, passId: string) =>
  jobGrant(ctx, {
    purpose: 'org_mode.job.quad.reset',
    job: 'quad.reset',
    orgId,
    mode,
    target: passId,
    tables: ['pass_quad_codes'],
  });

/**
 * One swap of the row `oldId` for the next generation, planned afresh each call. The swap is guarded by the row's id
 * and its window as read, not by the pass's version, so a write to the pass meanwhile does not stop it. True when it
 * changed the row; false when the row was no longer live (revoked, expired or rotated by another change).
 */
async function swapOnce(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  passId: string,
  oldId: string,
  startedAt: number,
): Promise<boolean> {
  const rotation = await planGuestRotation(ctx, { id: passId, orgId });
  if (!rotation) return false;
  const now = Math.max(ctx.clock.now(), startedAt + 1);
  const g = resetGrant(ctx, orgId, mode, passId);
  if (rotation.plan) replaceGuestRow(g, oldId, rotation.plan, now, rotation.from);
  else retireGuestRow(g, oldId, now);
  const results = await g.commit();
  return (results[0]?.meta.changes ?? 0) > 0;
}

/** False when the republish failed: the wallet copy still shows the old code. */
async function republish(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  passId: string,
): Promise<boolean> {
  try {
    await publishPass(ctx, {
      orgScope: { orgId, mode, principal: 'session' },
      passId,
      cause: 'admin',
      actor: { type: 'system', id: null },
      force: true,
      dispatch: false,
    });
    return true;
  } catch (error) {
    ctx.log.warn('quad.reset_publish_failed', { orgId, passId, code: errorCode(error) });
    return false;
  }
}
