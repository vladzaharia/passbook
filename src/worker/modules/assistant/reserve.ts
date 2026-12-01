import { CALENDAR_ZONE, DEFAULT_TIME_ZONE, resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import {
  AiBudgetPausedError,
  AiCreditsExhaustedError,
  AiDailyLimitError,
  AiRunActiveError,
  AiSharePausedError,
  AiUnavailableError,
} from '../../platform/errors-ai.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings, getPlatformSettings } from '../settings/service.ts';
import { localDate, periodAt, validZone } from '../usage/periods.ts';
import { periodRowsBetween } from '../usage/repo-daily.ts';
import { orgCredits, orgMonthMicros, platformMonthSums } from './repo-facts.ts';
import {
  insertRunIfAllowed,
  type ReserveInput,
  type RunKind,
  threadIsForeign,
} from './repo-runs.ts';

/** Run cap (the reservation) and the floor below which a run is refused before any call. */
export const RUN_CAP: Record<RunKind, number> = { create: 40, modify: 15 };
export const RUN_FLOOR: Record<RunKind, number> = { create: 20, modify: 6 };

/** Plans whose runs draw on the free bucket. */
const FREE_PRESETS: ReadonlySet<string> = new Set(['trial', 'developer']);
const NEAR_CAP_PERCENT = 95;
const FREE_PAUSED = 'The assistant is paused for free plans until next month.';

export interface ReserveRequest {
  orgId: string;
  userId: string;
  kind: RunKind;
  thread: ReserveInput['thread'];
  principal?: string | null;
  idempotencyKey?: string | null;
  operationId?: string | null;
}

export interface Reservation {
  runId: string;
  threadId: string;
  reservedCredits: number;
  platformMonth: string;
}

/** The org's month and local day: the stored period's zone when one holds `now`, else the org's setting. */
async function orgClock(ctx: ServiceContext, orgId: string, now: number) {
  // The next period is created before this one ends, so the newest row can start after `now`.
  const rows = await periodRowsBetween(ctx.env.DB, orgId, now, now + 1);
  const current = rows.find((r) => r.start_ms <= now && now < r.end_ms) ?? null;
  const wanted = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  const zone = current?.time_zone ?? (validZone(wanted) ? wanted : DEFAULT_TIME_ZONE);
  const { y, m, d } = localDate(now, zone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    month: current?.month ?? periodAt(now, zone).month,
    localDay: `${y}-${pad(m)}-${pad(d)}`,
  };
}

/**
 * Reserves credits for a run in one conditional insert (platform budget, free bucket, org month, org day,
 * concurrency, kill switch). Fail-closed: any refusal creates no row. A refusal is named by a second read.
 */
export async function reserveRun(ctx: ServiceContext, req: ReserveRequest): Promise<Reservation> {
  const db = ctx.env.DB;
  if (await threadIsForeign(db, req.orgId, req.userId, req.thread.id))
    throw new NotFoundError('Thread not found.', 'AI_THREAD_NOT_FOUND');
  const now = ctx.clock.now();
  const platform = await getPlatformSettings(ctx);
  const platformMonth = periodAt(now, DEFAULT_TIME_ZONE).month;
  const clock = await orgClock(ctx, req.orgId, now);
  const capMicros = platform['ai.monthlyBudgetUsd'] * 1_000_000;
  const freeCapMicros = Math.floor((capMicros * platform['ai.freeShare']) / 100);
  const reserveMicros = Math.floor((capMicros * platform['ai.reservePercent']) / 100);
  const heavyMicros = Math.floor((capMicros * platform['ai.heavyOrgPercent']) / 100);
  const dailyMax = platform['ai.orgDailyMax'];
  const concurrency = platform['ai.orgConcurrency'];

  const [sums, org] = await Promise.all([
    platformMonthSums(db, platformMonth),
    orgCredits(db, req.orgId, clock.month, clock.localDay),
  ]);
  const free = FREE_PRESETS.has(org.preset ?? '');
  // Near the cap a run reserves only its floor. Past the org's room the reservation shrinks to what is
  // left; below the floor the insert refuses.
  const base =
    sums.totalMicros * 100 >= capMicros * NEAR_CAP_PERCENT
      ? RUN_FLOOR[req.kind]
      : RUN_CAP[req.kind];
  const room = Math.min(org.limit - org.used - org.open, dailyMax - org.dayUsed - org.open);
  const reserved = Math.max(RUN_FLOOR[req.kind], Math.min(base, room));

  const input: ReserveInput = {
    id: ctx.ids.id(),
    orgId: req.orgId,
    userId: req.userId,
    kind: req.kind,
    thread: req.thread,
    principal: req.principal ?? null,
    idempotencyKey: req.idempotencyKey ?? null,
    operationId: req.operationId ?? null,
    reserved,
    platformMonth,
    freeBucket: free,
    enabled: platform['ai.enabled'],
    capMicros,
    freeCapMicros,
    reserveMicros,
    heavyMicros,
    concurrency,
    dailyMax,
    orgMonth: clock.month,
    localDay: clock.localDay,
    now,
  };

  let changes: number;
  try {
    changes = await insertRunIfAllowed(db, input);
  } catch (error) {
    // A unique error on the insert (a duplicate idempotency key) reads as an active run.
    if (classifyD1Error(error)?.kind === 'unique')
      throw refused(ctx, req.orgId, new AiRunActiveError());
    throw error;
  }
  if (changes > 0) {
    return { runId: input.id, threadId: req.thread.id, reservedCredits: reserved, platformMonth };
  }

  const current = await platformMonthSums(db, platformMonth);
  const facts = await orgCredits(db, req.orgId, clock.month, clock.localDay);
  const need = reserved * 10_000;
  if (!input.enabled) throw refused(ctx, req.orgId, new AiUnavailableError());
  if (current.totalMicros + need > capMicros)
    throw refused(ctx, req.orgId, new AiBudgetPausedError());
  if (free && current.freeMicros + need > freeCapMicros)
    throw refused(ctx, req.orgId, new AiBudgetPausedError(FREE_PAUSED));
  if (
    current.totalMicros + need > reserveMicros &&
    (await orgMonthMicros(db, req.orgId, platformMonth)) >= heavyMicros
  )
    throw refused(ctx, req.orgId, new AiSharePausedError(busyMessage(platformMonth)));
  if (facts.openRuns >= concurrency) throw refused(ctx, req.orgId, new AiRunActiveError());
  if (facts.used + facts.open + reserved > facts.limit)
    throw refused(ctx, req.orgId, new AiCreditsExhaustedError());
  if (facts.dayUsed + facts.open + reserved > dailyMax)
    throw refused(ctx, req.orgId, new AiDailyLimitError());
  // Every check passes now: another request took the room between the insert and this read.
  throw refused(ctx, req.orgId, new AiRunActiveError());
}

/** "It resets Dec 1." for the month after the platform month. */
function busyMessage(platformMonth: string): string {
  const [y, m] = platformMonth.split('-').map(Number) as [number, number];
  const next = new Date(Date.UTC(y, m, 1)).toLocaleString('en-US', {
    month: 'short',
    timeZone: CALENDAR_ZONE,
  });
  return `The assistant is busy this month. It resets ${next} 1.`;
}

function refused<E extends { code: string }>(ctx: ServiceContext, orgId: string, error: E): E {
  ctx.log.info('ai.budget.refused', { orgId, code: error.code });
  return error;
}
