import type { Mode } from '../../../shared/contracts/common.ts';
import { normaliseQuadCode } from '../../../shared/quad-code.ts';
import { type GrantPart, writePart } from '../../platform/authority-include.ts';
import { bumpIfSql, read } from '../../platform/counters.ts';
import { first } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadRefsOf } from './derive.ts';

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

/** Typed quad entry is closed for the org: a 429 to refuse with while scans and name lookup keep working; null when open. */
export async function quadCapError(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<AppError | null> {
  const now = ctx.clock.now();
  const hourAt = now - (now % HOUR_MS);
  const dayAt = now - (now % DAY_MS);
  const [hour, day] = await Promise.all([
    read(ctx.env.DB, hourKey(orgId, mode), hourAt),
    read(ctx.env.DB, dayKey(orgId, mode), dayAt),
  ]);
  const hourClosed = hour >= QUAD_ORG_MISSES_PER_HOUR;
  if (!hourClosed && day < QUAD_ORG_MISSES_PER_DAY) return null;
  ctx.log.warn('quad.cap_hit', {
    orgId,
    mode,
    code: hourClosed ? 'QUAD_CAP_HOUR' : 'QUAD_CAP_DAY',
  });
  const until = hourClosed ? hourAt + HOUR_MS : dayAt + DAY_MS;
  return new AppError(
    'SCAN_TOO_MANY_MISSES',
    429,
    'Too many codes not found. Wait a few minutes.',
    {
      headers: { 'retry-after': String(Math.max(1, Math.ceil((until - now) / 1000))) },
    },
  );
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
  for (const { key, at, cap } of budgets) {
    const { sql, params } = bumpIfSql(key, at, {
      sql: 'COALESCE((SELECT count FROM counters WHERE key = ? AND window_start = ?), 0) < ?',
      params: [key, at, cap],
    });
    await first<{ count: number }>(ctx.env.DB, sql, params);
  }
}

/**
 * The org's hour and day miss counters as parts of a stop grant, each applying only after the statement
 * before it changed a row. A counter at its cap stays there but still changes a row, so the chain holds.
 */
export function orgQuadMissParts(orgId: string, mode: Mode, now: number): GrantPart[] {
  return [
    { key: hourKey(orgId, mode), at: now - (now % HOUR_MS), cap: QUAD_ORG_MISSES_PER_HOUR },
    { key: dayKey(orgId, mode), at: now - (now % DAY_MS), cap: QUAD_ORG_MISSES_PER_DAY },
  ].map(({ key, at, cap }) =>
    writePart(
      `INSERT INTO counters (key, window_start, count) SELECT ?, ?, 1 WHERE changes()=1 AND {grant}
    ON CONFLICT (key, window_start) DO UPDATE SET count=MIN(count+1, ?) RETURNING count`,
      [key, at, cap],
    ),
  );
}
