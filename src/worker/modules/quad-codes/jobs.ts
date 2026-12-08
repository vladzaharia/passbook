import type { Mode } from '../../../shared/contracts/common.ts';
import type { JobOf } from '../../jobs/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import { lte } from '../../platform/authority-expr.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { dispatchSafely } from '../delivery/issuance-intent.ts';
import { publishPass } from '../passes/publish.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { passCarriesDigest } from '../passes/repo-scan-code-seal.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { insertQuadRow, passesWithoutQuad, printsWithoutQuad } from './repo.ts';
import {
  claimReset,
  type ResetPassRow,
  resetById,
  resetPage,
  setResetProgress,
} from './repo-reset.ts';
import { GUEST_CURSOR, GUEST_PAGE, resetGuestPage } from './reset-guest.ts';
import { planPassQuad, planPrintQuad, withQuadRetry } from './service.ts';

const PAGE = 25;

/**
 * One page of an org's passes with no QuadCode row: each gets one, derived from its scan code. The next page is
 * queued after the last id. A pass whose row a rotation or create wrote first is skipped by the insert guard.
 */
export async function handleQuadBackfill(
  job: JobOf<'quad.backfill'>,
  ctx: ServiceContext,
): Promise<void> {
  const rows = await passesWithoutQuad(ctx.env.DB, job.orgId, job.after, PAGE);
  let made = 0;
  for (const row of rows) {
    const stored = await getPass(ctx.env.DB, row.id, job.orgId);
    if (!stored?.scanCodeDigest) continue;
    const pass = { id: row.id, orgId: job.orgId, mode: row.mode };
    const code = await scanCodeOf(ctx, stored);
    if (code === null) continue;
    await withQuadRetry(
      () => planPassQuad(ctx, pass, code),
      async (plan) => {
        const g = jobGrant(ctx, {
          purpose: 'org_mode.job.quad.backfill',
          job: 'quad.backfill',
          orgId: job.orgId,
          mode: row.mode,
          target: row.id,
          tables: ['pass_quad_codes'],
        });
        insertQuadRow(g, plan, ctx.clock.now(), stored.scanCodeDigest ?? undefined);
        await g.commit();
      },
    );
    made += 1;
  }
  const prints = await printsWithoutQuad(ctx.env.DB, job.orgId, PAGE);
  for (const print of prints) {
    await withQuadRetry(
      () => planPrintQuad(ctx, { ...print, orgId: job.orgId }),
      async (plan) => {
        const g = jobGrant(ctx, {
          purpose: 'org_mode.job.quad.backfill',
          job: 'quad.backfill',
          orgId: job.orgId,
          mode: print.mode,
          target: print.passId,
          tables: ['pass_quad_codes'],
        });
        insertQuadRow(g, plan, ctx.clock.now());
        await g.commit();
      },
    );
    made += 1;
  }
  ctx.log.info('quad.backfill', { orgId: job.orgId, made });
  const last = rows.at(-1);
  if ((rows.length === PAGE || prints.length === PAGE) && (last || job.after !== undefined))
    await ctx.env.JOBS.send({ ...job, after: last ? last.id : job.after });
}

const RESET_PAGE = 10;

/**
 * One page of a QuadCode reset. A pass whose live row is no newer than the run's start gets the next
 * generation (its full key and barcode stay) and a forced republish, so its wallet copy shows the new code.
 * A pass the page already moved has a newer row and is only republished, so a rerun never bumps twice.
 * A pass whose new code cannot be made loses its old one all the same and is counted in `failed`.
 * Then the live guest codes of the org and mode get the same (see reset-guest.ts), under a `g:` cursor.
 * Each page saves its last id and time, so a stopped run can resume; the last page closes the run.
 */
export async function handleQuadReset(
  job: JobOf<'quad.reset'>,
  ctx: ServiceContext,
): Promise<void> {
  const reset = await resetById(ctx.env.DB, job.resetId);
  if (!reset || reset.orgId !== job.orgId || reset.finishedAt !== null) return;
  // A page a later one already passed is a redelivery.
  if (job.after < reset.cursor) return;
  const { startedAt, mode } = reset;
  // Two chains of one run (a resume that met a slow page) cannot both take this page.
  const claim = resetGrant(ctx, job.orgId, mode, reset.id, 'quad_resets');
  claimReset(claim, reset, job.after, ctx.clock.now());
  if (!(await claim.commit())[0]?.meta.changes) return superseded(ctx, job);
  const guestPhase = job.after.startsWith(GUEST_CURSOR);
  const guests = guestPhase
    ? await resetGuestPage(ctx, job.orgId, mode, startedAt, job.after.slice(GUEST_CURSOR.length))
    : null;
  const rows = guestPhase
    ? []
    : await resetPage(ctx.env.DB, job.orgId, mode, startedAt, job.after, RESET_PAGE);
  let changed = 0;
  let failed = guests?.failed ?? 0;
  for (const row of rows) {
    if (row.rowAt <= startedAt) {
      try {
        if (
          !(await twice(ctx, 'quad.reset_pass_retry', row.id, () =>
            bumpPassQuad(ctx, job.orgId, mode, row, startedAt),
          ))
        )
          failed += 1;
      } catch (error) {
        failed += 1;
        ctx.log.warn('quad.reset_pass_failed', {
          orgId: job.orgId,
          passId: row.id,
          code: errorCode(error),
        });
        await retireOrLog(ctx, job.orgId, mode, row, startedAt);
      }
    }
    if (row.status !== 'active') continue;
    try {
      const published = await publishPass(ctx, {
        orgScope: { orgId: job.orgId, mode, principal: 'session' },
        passId: row.id,
        cause: 'admin',
        actor: { type: 'system', id: null },
        force: true,
        dispatch: false,
      });
      if (published.changed) changed += 1;
    } catch (error) {
      ctx.log.warn('quad.reset_publish_failed', {
        orgId: job.orgId,
        passId: row.id,
        code: errorCode(error),
      });
    }
  }
  if (changed > 0) await dispatchSafely(ctx);
  const last = rows.at(-1);
  const finished = guests ? guests.rows < GUEST_PAGE : false;
  // The passes end into the guest codes, which end the run.
  const next = guests
    ? guests.last
      ? GUEST_CURSOR + guests.last
      : job.after
    : rows.length < RESET_PAGE
      ? GUEST_CURSOR
      : (last?.id ?? job.after);
  const done = Math.min(reset.total, reset.done + rows.length + (guests?.rows ?? 0));
  const g = resetGrant(ctx, job.orgId, mode, reset.id, 'quad_resets');
  setResetProgress(g, reset.id, job.after, {
    done,
    failed: reset.failed + failed,
    cursor: next,
    updatedAt: ctx.clock.now(),
    finishedAt: finished ? ctx.clock.now() : null,
  });
  if (!(await g.commit())[0]?.meta.changes) return superseded(ctx, job);
  if (finished) {
    await recordAudit(ctx, {
      orgId: job.orgId,
      actorType: 'system',
      actorId: null,
      action: 'quad.reset_finished',
      targetType: 'org',
      targetId: job.orgId,
      detail: { resetId: reset.id, mode, total: reset.total, done, failed: reset.failed + failed },
    });
  }
  ctx.log.info('quad.reset_page', {
    orgId: job.orgId,
    resetId: reset.id,
    passes: rows.length,
    guests: guests?.rows ?? 0,
    failed,
  });
  if (!finished) await ctx.env.JOBS.send({ ...job, after: next });
}

/** The pass's live row, if it is no newer than the run's start: the only one a reset may retire. */
const oldLiveRow = (passId: string, startedAt: number) =>
  exists('pass_quad_codes', {
    pass_id: passId,
    source: 'pass',
    retired_at: null,
    created_at: lte(startedAt),
  });

function resetGrant(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  target: string,
  table: 'pass_quad_codes' | 'quad_resets' = 'pass_quad_codes',
) {
  return jobGrant(ctx, {
    purpose:
      table === 'quad_resets' ? 'org_mode.job.quad.reset_progress' : 'org_mode.job.quad.reset',
    job: 'quad.reset',
    orgId,
    mode,
    target,
    tables: [table],
  });
}

/** Runs a pass step again once before it counts as failed. */
async function twice<T>(
  ctx: ServiceContext,
  event: string,
  passId: string,
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    ctx.log.info(event, { passId, code: errorCode(error) });
    return step();
  }
}

const errorCode = (error: unknown): string => (error instanceof AppError ? error.code : 'internal');

function superseded(ctx: ServiceContext, job: JobOf<'quad.reset'>): void {
  ctx.log.info('quad.reset_superseded', { orgId: job.orgId, resetId: job.resetId });
}

/** A failed retire is logged and the page goes on. */
async function retireOrLog(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  row: ResetPassRow,
  startedAt: number,
): Promise<void> {
  try {
    await twice(ctx, 'quad.reset_pass_retry', row.id, () =>
      retireOldQuad(ctx, orgId, mode, row, startedAt),
    );
  } catch (error) {
    ctx.log.warn('quad.reset_retire_failed', { orgId, passId: row.id, code: errorCode(error) });
  }
}

/** Retires the pass's old live row with no new one, so a reader answers that the code was replaced. */
async function retireOldQuad(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  row: ResetPassRow,
  startedAt: number,
): Promise<void> {
  const g = resetGrant(ctx, orgId, mode, row.id);
  const now = Math.max(ctx.clock.now(), startedAt + 1);
  g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: { pass_id: row.id, source: 'pass', retired_at: null },
    when: [oldLiveRow(row.id, startedAt)],
  });
  await g.commit();
}

/**
 * Retires the pass's old live row and adds the next generation, only while the pass still has its scan code.
 * Both writes need the old row still live: a duplicate delivery or a New code that came first leaves the pass as it is.
 * False when the pass has no scan code to derive from; its old row is retired all the same.
 */
async function bumpPassQuad(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  row: ResetPassRow,
  startedAt: number,
): Promise<boolean> {
  const pass = { id: row.id, orgId, mode, scanCodeDigest: row.digest };
  const code = await scanCodeOf(ctx, pass);
  if (code === null || row.digest === null) {
    await retireOldQuad(ctx, orgId, mode, row, startedAt);
    return false;
  }
  const digest = row.digest;
  await withQuadRetry(
    () => planPassQuad(ctx, pass, code),
    async (plan) => {
      const g = resetGrant(ctx, orgId, mode, row.id);
      // The new row is made after the run's start, so it is never taken for an old one.
      const now = Math.max(ctx.clock.now(), startedAt + 1);
      g.update('pass_quad_codes', {
        set: { retired_at: now },
        where: { pass_id: row.id, source: 'pass', retired_at: null },
        when: [passCarriesDigest(row.id, digest), oldLiveRow(row.id, startedAt)],
      });
      // Lands only when the retire did: no live row is left.
      insertQuadRow(g, plan, now, digest, [
        notExists('pass_quad_codes', { pass_id: row.id, source: 'pass', retired_at: null }),
      ]);
      await g.commit();
    },
  );
  return true;
}
