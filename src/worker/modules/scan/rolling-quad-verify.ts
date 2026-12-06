import { normaliseQuadCode } from '../../../shared/quad-code.ts';
import { markAllows, periodFor, stepFor } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { rollingQuadKeys } from '../passes/rolling-keys.ts';
import { liveQuad, QUAD_HALF, quadLocator, quadLocRefs } from '../passes/rolling-quad.ts';
import type { ScanActor } from './guard.ts';
import { type Candidate, candidatesByScopes } from './repo-lookup.ts';
import { type RollingRaw, rollingSeedCheck, rowOf } from './repo-rolling-marks.ts';
import { byQuadLocStmt, QUAD_LOC_MAX, quadStepCheck, raiseQuadMark } from './repo-rolling-quad.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

/** A typed rolling QuadCode at the door: its sealed rows are the last statement of the plan. */
export interface RollingQuadRead {
  locator: string;
  live: string;
  rowIndex: number;
  refs?: object;
}

export type RollingQuadVerdict =
  | { ok: true; passId: string; handleRef: string; step: number }
  | { ok: false; reason: 'none' | 'ambiguous' | 'used' };

/** The locator statement for typed input, or null when it is not a QuadCode (or the org's typed cap is hit). */
export async function rollingQuadStmt(
  ctx: ServiceContext,
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  code: string,
): Promise<{ stmt: D1PreparedStatement; locator: string; live: string } | null> {
  const quad = normaliseQuadCode(code);
  if (!quad) return null;
  const locator = quad.slice(0, QUAD_HALF);
  const refs = await quadLocRefs(ctx.env, actor.orgId, actor.mode, locator);
  if (refs.length === 0) return null;
  return {
    stmt: byQuadLocStmt(ctx.env.DB, actor.orgId, actor.mode, refs),
    locator,
    live: quad.slice(QUAD_HALF),
  };
}

function sameChars(a: string, b: string): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Which pass, if any, the typed code names right now: each candidate's live quad for this step and the one before
 * (the period is Apple's, at least 1800 s), compared without an early exit. Two live matches are refused. A step
 * at or below the typed mark is a replay. Nothing is written.
 */
export async function verifyRollingQuad(
  ctx: ServiceContext,
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  read: RollingQuadRead,
  result: D1Result | undefined,
  nowMs: number,
): Promise<RollingQuadVerdict> {
  const raw = (result?.results ?? []) as unknown as RollingRaw[];
  if (raw.length > QUAD_LOC_MAX) {
    ctx.log.warn('quad.loc_crowded', {
      orgId: actor.orgId,
      mode: actor.mode,
      code: 'QUAD_LOC_CROWDED',
    });
    return { ok: false, reason: 'ambiguous' };
  }
  const ring = await loadKekRing(ctx.env);
  const hits: { passId: string; handleRef: string; step: number; mark: number | null }[] = [];
  for (const row of raw.map((r) => rowOf(r, actor.orgId))) {
    const { master, seed, handle } = await rollingQuadKeys(ctx.env, ring, row);
    if (!sameChars(await quadLocator(master, handle), read.locator)) continue;
    const cur = stepFor(nowMs, periodFor('A', row.intervalS));
    let matched: number | null = null;
    for (const step of [cur, cur - 1]) {
      if (step < 0) continue;
      if (
        sameChars(await liveQuad(master, seed, step), read.live) &&
        (matched === null || step > matched)
      )
        matched = step;
    }
    if (matched !== null)
      hits.push({ passId: row.passId, handleRef: row.handleRef, step: matched, mark: row.mark });
  }
  if (hits.length > 1) {
    ctx.log.warn('quad.live_ambiguous', {
      orgId: actor.orgId,
      mode: actor.mode,
      code: 'QUAD_LIVE_AMBIGUOUS',
    });
    return { ok: false, reason: 'ambiguous' };
  }
  const hit = hits[0];
  if (!hit) return { ok: false, reason: 'none' };
  if (!markAllows('credential', hit.step, hit.mark)) return { ok: false, reason: 'used' };
  return { ok: true, passId: hit.passId, handleRef: hit.handleRef, step: hit.step };
}

const asCandidates = async (
  ctx: ServiceContext,
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  passId: string,
  refs: object = {},
): Promise<Candidate[]> =>
  (await candidatesByScopes(ctx.env.DB, [{ orgId: actor.orgId, mode: actor.mode, passId }])).map(
    (c) => Object.assign(c, refs, { matchedBy: 'quad' as const }),
  );

/** A read-only look (resolve, lookup): the pass the code names, or none. Uses nothing up. */
export async function peekRollingQuad(
  ctx: ServiceContext,
  actor: ScanActor,
  read: RollingQuadRead,
  results: readonly D1Result[],
): Promise<Candidate[]> {
  const verdict = await verifyRollingQuad(
    ctx,
    actor,
    read,
    results[read.rowIndex],
    actor.gateAt ?? ctx.clock.now(),
  );
  return verdict.ok ? asCandidates(ctx, actor, verdict.passId, read.refs) : [];
}

/** What a claiming read verified and still has to spend. */
export type QuadSpend = Extract<RollingQuadVerdict, { ok: true }> & { refs?: object };

/** A claiming read, first half: the candidates the code names and the step to spend once the claim is held. Writes nothing. */
export async function readRollingQuad(
  ctx: ServiceContext,
  actor: ScanActor,
  read: RollingQuadRead,
  results: readonly D1Result[],
): Promise<{ candidates: Candidate[]; spend: QuadSpend | null }> {
  const verdict = await verifyRollingQuad(
    ctx,
    actor,
    read,
    results[read.rowIndex],
    actor.gateAt ?? ctx.clock.now(),
  );
  if (!verdict.ok) {
    if (verdict.reason === 'used')
      ctx.log.info('scan.rolling_refused', { orgId: actor.orgId, code: 'ROLLING_USED' });
    return { candidates: [], spend: null };
  }
  return {
    candidates: await asCandidates(ctx, actor, verdict.passId, read.refs),
    spend: { ...verdict, ...(read.refs ? { refs: read.refs } : {}) },
  };
}

/**
 * A claiming read, second half: the step is spent with one write fenced on the seed that was read and on the mark
 * still being below the step. False when another entry spent it first or the seed changed: nothing is admitted.
 */
export async function spendRollingQuad(
  ctx: ServiceContext,
  actor: ScanActor,
  spend: QuadSpend,
): Promise<boolean> {
  try {
    const now = ctx.clock.now();
    const g = scanWriteGrant(ctx, actor, {
      purpose: 'org_mode.scan.rolling_quad_mark',
      now,
      tables: ['pass_rolling_quad_marks'],
      checks: [
        rollingSeedCheck(spend.passId, spend.handleRef),
        quadStepCheck(spend.passId, spend.step),
      ],
    });
    raiseQuadMark(g, spend.passId, spend.step, now);
    await g.commit();
    return true;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.info('scan.rolling_refused', { orgId: actor.orgId, code: error.code });
    return false;
  }
}
