import type { Mode } from '../../../shared/contracts/common.ts';
import {
  QUAD_RESET_COOLDOWN_MS,
  type QuadResetStatus,
} from '../../../shared/contracts/quad-code.ts';
import { grant } from '../../platform/authority.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import {
  countResetPasses,
  insertReset,
  latestReset,
  type QuadReset,
  touchReset,
} from './repo-reset.ts';
import { countResetGuests } from './repo-reset-guest.ts';

/** An open run no page has touched for this long is taken for stopped, and a start resumes it. */
export const RESET_STALE_MS = 15 * 60 * 1000;

export const RESET_COOLDOWN_MS = QUAD_RESET_COOLDOWN_MS;

/** 429 `QUAD_RESET_COOLDOWN`: the last reset began less than an hour ago; Retry-After says when it opens. */
export class QuadResetCooldownError extends AppError {
  constructor(opensAt: number, now: number) {
    super(
      'QUAD_RESET_COOLDOWN',
      429,
      'QuadCodes were reset less than an hour ago. Try again later.',
      {
        headers: { 'retry-after': String(Math.max(1, Math.ceil((opensAt - now) / 1000))) },
      },
    );
  }
}

/** A run is open for this org and mode: it must end before another starts. */
export class QuadResetRunningError extends ConflictError {
  constructor() {
    super('QuadCodes are being reset. Wait for it to finish.', 'QUAD_RESET_RUNNING');
  }
}

export const toResetStatus = (r: QuadReset): QuadResetStatus => ({
  id: r.id,
  mode: r.mode,
  total: r.total,
  done: r.done,
  failed: r.failed,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
  state: r.finishedAt === null ? 'running' : r.failed > 0 ? 'finished_with_failures' : 'done',
});

/**
 * Opens a run for the org and mode of the authority and queues its first page. One run is open at a time:
 * the unique index refuses a second. The audit entry carries counts only.
 */
export async function startQuadReset(
  ctx: ServiceContext,
  actor: Actor,
  authority: TenantPassWrite,
  mode: Mode,
): Promise<QuadResetStatus> {
  const orgId = authority.orgId;
  const now = ctx.clock.now();
  const open = await latestReset(ctx.env.DB, orgId, mode);
  if (open && open.finishedAt === null) {
    if (now - open.updatedAt <= RESET_STALE_MS) throw new QuadResetRunningError();
    return resumeQuadReset(ctx, actor, authority, open, now);
  }
  if (open && now - open.startedAt < RESET_COOLDOWN_MS)
    throw new QuadResetCooldownError(open.startedAt + RESET_COOLDOWN_MS, now);
  const row: QuadReset = {
    id: ctx.ids.id(),
    orgId,
    mode,
    startedAt: now,
    finishedAt: null,
    total:
      (await countResetPasses(ctx.env.DB, orgId, mode, now)) +
      (await countResetGuests(ctx.env.DB, orgId, mode, now)),
    done: 0,
    failed: 0,
    cursor: '',
    updatedAt: now,
  };
  const g = grant(ctx, {
    purpose: 'org_mode.quad.reset_start',
    principal: tenantPrincipal(authority),
    target: orgId,
    checks: capabilityChecks(authority),
    tables: ['quad_resets'],
  });
  insertReset(g, row);
  try {
    await g.commit();
  } catch (error) {
    const info = classifyD1Error(error);
    if (info?.kind === 'unique' && info.detail.startsWith('quad_resets'))
      throw new QuadResetRunningError();
    throw error;
  }
  await ctx.env.JOBS.send({ kind: 'quad.reset', orgId, resetId: row.id, after: '' });
  await recordAudit(ctx, {
    orgId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'quad.reset_started',
    targetType: 'org',
    targetId: orgId,
    detail: { resetId: row.id, mode, passes: row.total },
  });
  ctx.log.info('quad.reset_started', { orgId, resetId: row.id, passes: row.total });
  return toResetStatus(row);
}

/** Queues a stopped run again from its cursor, under the same id. A page that moved it meanwhile leaves it to that page. */
async function resumeQuadReset(
  ctx: ServiceContext,
  actor: Actor,
  authority: TenantPassWrite,
  open: QuadReset,
  now: number,
): Promise<QuadResetStatus> {
  const g = grant(ctx, {
    purpose: 'org_mode.quad.reset_resume',
    principal: tenantPrincipal(authority),
    target: authority.orgId,
    checks: capabilityChecks(authority),
    tables: ['quad_resets'],
  });
  touchReset(g, open.id, open.updatedAt, now);
  if (!(await g.commit())[0]?.meta.changes) return toResetStatus(open);
  await ctx.env.JOBS.send({
    kind: 'quad.reset',
    orgId: authority.orgId,
    resetId: open.id,
    after: open.cursor,
  });
  await recordAudit(ctx, {
    orgId: authority.orgId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'quad.reset_started',
    targetType: 'org',
    targetId: authority.orgId,
    detail: { resetId: open.id, mode: open.mode, passes: open.total, resumed: true },
  });
  ctx.log.info('quad.reset_resumed', { orgId: authority.orgId, resetId: open.id });
  return toResetStatus({ ...open, updatedAt: now });
}

/** The newest run of the org and mode; null before the first. */
export async function readQuadReset(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<QuadResetStatus | null> {
  const row = await latestReset(ctx.env.DB, orgId, mode);
  return row ? toResetStatus(row) : null;
}
