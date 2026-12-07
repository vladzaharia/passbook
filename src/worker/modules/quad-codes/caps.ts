import type { Mode } from '../../../shared/contracts/common.ts';
import { normaliseQuadCode } from '../../../shared/quad-code.ts';
import type { GrantPart } from '../../platform/authority-include.ts';
import { stmt } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadRefsOf } from './derive.ts';
import { bumpMissCounter, missGrantParts } from './repo-caps.ts';

/** Misses of typed QuadCode entry for a whole org and mode, every staff device together. */
export const QUAD_ORG_MISSES_PER_HOUR = 600;
export const QUAD_ORG_MISSES_PER_DAY = 3000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export const hourKey = (orgId: string, mode: Mode) => `quad:miss:h:${orgId}:${mode}`;
export const dayKey = (orgId: string, mode: Mode) => `quad:miss:d:${orgId}:${mode}`;

/** The keyed references of a typed QuadCode under every live key version; none when the input is not one. */
export async function typedQuadRefs(
  env: object,
  orgId: string,
  mode: Mode,
  input: { method?: string; code?: string },
): Promise<string[]> {
  if (input.method !== 'manual' || typeof input.code !== 'string') return [];
  const quad = normaliseQuadCode(input.code);
  return quad ? quadRefsOf(env, orgId, mode, quad) : [];
}

/** A miss on a typed code that names a QuadCode listing: counted apart from plain misses. */
export async function typedQuadMiss(
  env: object,
  actor: { orgId: string; mode: Mode },
  input: { method?: string; code?: string },
  reason: string | null | undefined,
): Promise<boolean> {
  if (reason !== 'not_found' && reason !== 'code_replaced') return false;
  return (await typedQuadRefs(env, actor.orgId, actor.mode, input)).length > 0;
}

/** The org's hour and day miss counters, read in one statement so a candidate batch can carry them. */
export function quadCapStmt(
  db: D1Database,
  orgId: string,
  mode: Mode,
  now: number,
): D1PreparedStatement {
  return stmt(
    db,
    'SELECT key, count FROM counters WHERE (key = ? AND window_start = ?) OR (key = ? AND window_start = ?)',
    [hourKey(orgId, mode), now - (now % HOUR_MS), dayKey(orgId, mode), now - (now % DAY_MS)],
  );
}

/** Typed quad entry is closed for the org: a 429 to refuse with while scans and name lookup keep working; null when open. */
export function quadCapErrorOf(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  counters: D1Result | undefined,
  now: number,
): AppError | null {
  const rows = (counters?.results ?? []) as { key: string; count: number }[];
  const countOf = (key: string) => rows.find((row) => row.key === key)?.count ?? 0;
  const hourClosed = countOf(hourKey(orgId, mode)) >= QUAD_ORG_MISSES_PER_HOUR;
  if (!hourClosed && countOf(dayKey(orgId, mode)) < QUAD_ORG_MISSES_PER_DAY) return null;
  ctx.log.warn('quad.cap_hit', {
    orgId,
    mode,
    code: hourClosed ? 'QUAD_CAP_HOUR' : 'QUAD_CAP_DAY',
  });
  const until = hourClosed ? now - (now % HOUR_MS) + HOUR_MS : now - (now % DAY_MS) + DAY_MS;
  return new AppError(
    'SCAN_TOO_MANY_MISSES',
    429,
    'Too many codes not found. Wait a few minutes.',
    {
      headers: { 'retry-after': String(Math.max(1, Math.ceil((until - now) / 1000))) },
    },
  );
}

/** As `quadCapErrorOf`, with its own read. */
export async function quadCapError(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<AppError | null> {
  const now = ctx.clock.now();
  const counters = await quadCapStmt(ctx.env.DB, orgId, mode, now).all();
  return quadCapErrorOf(ctx, orgId, mode, counters, now);
}

/** As `quadCapError`, thrown. */
export async function refuseOverQuadCap(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<void> {
  const error = await quadCapError(ctx, orgId, mode);
  if (error) throw error;
}

/** Counts one typed quad miss on the org's hour and day budgets; a counter at its cap stays there. */
export async function countOrgQuadMiss(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<void> {
  const now = ctx.clock.now();
  const budgets = [
    { key: hourKey(orgId, mode), at: now - (now % HOUR_MS), cap: QUAD_ORG_MISSES_PER_HOUR },
    { key: dayKey(orgId, mode), at: now - (now % DAY_MS), cap: QUAD_ORG_MISSES_PER_DAY },
  ];
  for (const budget of budgets) await bumpMissCounter(ctx.env.DB, budget);
}

/**
 * The org's hour and day miss counters as parts of a stop grant, each applying only after the statement
 * before it changed a row. A counter at its cap stays there but still changes a row, so the chain holds.
 */
export function orgQuadMissParts(orgId: string, mode: Mode, now: number): GrantPart[] {
  return missGrantParts([
    { key: hourKey(orgId, mode), at: now - (now % HOUR_MS), cap: QUAD_ORG_MISSES_PER_HOUR },
    { key: dayKey(orgId, mode), at: now - (now % DAY_MS), cap: QUAD_ORG_MISSES_PER_DAY },
  ]);
}
