import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import { all, first } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { dispatchSafely } from '../delivery/issuance-intent.ts';
import { publishPass } from '../passes/publish.ts';
import { planGuestRotation } from './guest-rotate.ts';
import { retireGuestRow, rotateGuestRow } from './repo-guest.ts';
import { isQuadCollision } from './service.ts';

/** A reset's guest phase has its own cursor in the run's `cursor` column: this prefix, then the last guest row id. It sorts after every pass id. */
export const GUEST_CURSOR = 'g:';
export const GUEST_PAGE = 10;

interface Candidate {
  id: string;
  passId: string;
  digest: string | null;
  version: number;
}

/** Live guest rows of the org and mode that the run did not make and whose window has not ended, in id order. */
const CANDIDATES = `FROM pass_quad_codes q JOIN passes p ON p.id = q.pass_id AND p.org_id = q.org_id
  WHERE q.org_id = ? AND q.mode = ? AND q.source = 'guest' AND q.retired_at IS NULL
    AND q.created_at <= ? AND q.expires_at > ?`;

export async function countResetGuests(
  db: D1Database,
  orgId: string,
  mode: Mode,
  startedAt: number,
): Promise<number> {
  const row = await first<{ n: number }>(db, `SELECT COUNT(*) AS n ${CANDIDATES}`, [
    orgId,
    mode,
    startedAt,
    startedAt,
  ]);
  return row?.n ?? 0;
}

const errorCode = (error: unknown): string =>
  error instanceof AppError ? error.code : isQuadCollision(error) ? 'quad_collision' : 'internal';

/**
 * One page of the reset's guest phase: each live guest code after `after` moves to the next generation
 * (or is revoked when no code is free), and its pass is republished. A row the run already moved is retired
 * or newer than the run's start, so a rerun never moves a code twice. A pass whose swap collides or throws is
 * counted failed and the page goes on. Returns the rows read, the failures and the last row id.
 */
export async function resetGuestPage(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  startedAt: number,
  after: string,
): Promise<{ rows: number; failed: number; last: string | null }> {
  const rows = (
    await all<{ id: string; pass_id: string; scan_code: string | null; version: number }>(
      ctx.env.DB,
      `SELECT q.id, q.pass_id, p.scan_code, p.version ${CANDIDATES} AND q.id > ? ORDER BY q.id LIMIT ?`,
      [orgId, mode, startedAt, startedAt, after, GUEST_PAGE],
    )
  ).map(
    (r): Candidate => ({ id: r.id, passId: r.pass_id, digest: r.scan_code, version: r.version }),
  );
  let failed = 0;
  let changed = 0;
  for (const row of rows) {
    try {
      if (await rotateOne(ctx, orgId, mode, row, startedAt)) changed += 1;
    } catch (error) {
      failed += 1;
      ctx.log.warn('quad.reset_pass_failed', { orgId, passId: row.passId, code: errorCode(error) });
      continue;
    }
    await republish(ctx, orgId, mode, row.passId);
  }
  if (changed > 0) await dispatchSafely(ctx);
  return { rows: rows.length, failed, last: rows.at(-1)?.id ?? null };
}

/** True when this call moved the code; false when the pass had none left to move or another change got there first. */
async function rotateOne(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  row: Candidate,
  startedAt: number,
): Promise<boolean> {
  if (row.digest === null) throw new AppError('quad_no_scan_code', 409, 'Pass has no scan code.');
  const rotation = await planGuestRotation(ctx, { id: row.passId, orgId });
  if (!rotation) return false;
  const now = Math.max(ctx.clock.now(), startedAt + 1);
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.quad.reset',
    job: 'quad.reset',
    orgId,
    mode,
    target: row.passId,
    tables: ['pass_quad_codes'],
  });
  if (rotation.plan)
    rotateGuestRow(g, row.passId, rotation.plan, row.digest, row.version, now, rotation.from);
  else retireGuestRow(g, row.id, now);
  const results = await g.commit();
  return (results[0]?.meta.changes ?? 0) > 0;
}

async function republish(ctx: ServiceContext, orgId: string, mode: Mode, passId: string) {
  try {
    await publishPass(ctx, {
      orgScope: { orgId, mode, principal: 'session' },
      passId,
      cause: 'admin',
      actor: { type: 'system', id: null },
      force: true,
      dispatch: false,
    });
  } catch (error) {
    ctx.log.warn('quad.reset_publish_failed', { orgId, passId, code: errorCode(error) });
  }
}
