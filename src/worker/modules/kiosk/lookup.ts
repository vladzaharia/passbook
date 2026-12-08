import type { z } from 'zod';
import type { KioskLookupSchema, KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { bumpIfStmt } from '../../platform/counters.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, RateLimitedError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { lookupHashOf } from '../scan/codes.ts';
import type { ScanActor } from '../scan/guard.ts';
import { decodePlatformSettings, platformSettingsStmt } from '../settings/service.ts';
import {
  countKioskLookup,
  kioskLockState,
  refundKioskMiss,
  reserveKioskMiss,
  settleKioskMiss,
} from './device-lock.ts';
import { cancelAdmitOnAct, issueHandles } from './handles.ts';
import { admissible } from './lookup-eligible.ts';
import { withFloor } from './lookup-floor.ts';
import { findMeOffered, kioskSettingsOf, requireInOut, requireSelfCheckIn } from './lookup-gate.ts';
import { firstNameOf, inputKey } from './lookup-keys.ts';
import {
  guardianPassIds,
  type KioskPassRow,
  keyedPassIds,
  memberPassIds,
  passRowsByIds,
} from './repo-lookup.ts';
import { refundSharedMiss, reserveSharedMiss } from './shared-miss.ts';

type View = z.infer<typeof KioskViewSchema>;
type Body = z.infer<typeof KioskLookupSchema>;

/** A screen holds at most this many rows. */
export const MAX_ROWS = 4;

const SEE_DESK: View = { screen: 'see_desk' };

/** The two digits a guest can read off a card to tell two people of one name apart. */
export function serialTail(serial: string): string {
  return serial.replace(/\D/g, '').slice(-2).padStart(2, '0');
}

/** First name only, at most 24 characters; a pass with none shows as "Guest". */
export function greetName(pass: KioskPassRow): string {
  const first = firstNameOf(pass.personalization);
  return (first ?? 'Guest').replace(/\s+/g, ' ').slice(0, 24).trim() || 'Guest';
}

async function candidateIds(ctx: ServiceContext, actor: ScanActor, body: Body): Promise<string[]> {
  const db = ctx.env.DB;
  if (body.kind === 'member')
    return memberPassIds(db, actor.orgId, actor.mode, await lookupHashOf(body.value));
  const key = await inputKey(ctx.env, actor.orgId, body.kind, body.value);
  return key ? keyedPassIds(db, actor.orgId, actor.mode, body.kind, key) : [];
}

/** The platform's per-device rate limit and the org's hourly lookup budget, shared by all its kiosks. */
async function spendHourly(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  await enforceRateLimit(ctx.env, 'RL_SCAN_LOOKUP', actor.actorKey);
  const now = ctx.clock.now();
  const hour = now - (now % 3_600_000);
  const [settings, counter] = await ctx.env.DB.batch<Record<string, unknown>>([
    platformSettingsStmt(ctx.env.DB),
    bumpIfStmt(ctx.env.DB, `scan:lk:org:${actor.orgId}:${actor.mode}`, hour, {
      sql: '1',
      params: [],
    }),
  ]);
  if (!settings) throw new Error('Missing lookup settings result');
  const count = counter?.results?.[0]?.count;
  if (typeof count === 'number' && count > decodePlatformSettings(settings)['scan.lookupsPerHour'])
    throw new RateLimitedError(Math.ceil((hour + 3_600_000 - now) / 1000));
}

/** A refusal (AppError) is expected and logs `warn`; a D1 error or anything else is a fault and logs `error`. */
export function logCandidateFailure(
  ctx: ServiceContext,
  actor: ScanActor,
  event: string,
  error: unknown,
): void {
  if (error instanceof AppError) {
    ctx.log.warn(event, { orgId: actor.orgId, code: error.code });
    return;
  }
  const d1 = classifyD1Error(error);
  ctx.log.error(event, {
    orgId: actor.orgId,
    code: d1 ? `KIOSK_CANDIDATE_D1_${d1.kind.toUpperCase()}` : 'KIOSK_CANDIDATE_ERROR',
  });
}

/** An error on one candidate means it is not admissible: it never changes the answer's shape. */
export async function admissibleOrNot(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  out: boolean,
): Promise<boolean> {
  try {
    return await admissible(ctx, actor, passId, out);
  } catch (error) {
    logCandidateFailure(ctx, actor, 'kiosk.lookup.candidate_failed', error);
    return false;
  }
}

/** Find me. Exact match only; up to four first names with a serial tail, each under a single-use handle. */
export function kioskLookup(ctx: ServiceContext, actor: ScanActor, body: Body): Promise<View> {
  return withFloor(ctx, async () => {
    await requireSelfCheckIn(ctx, actor);
    await cancelAdmitOnAct(ctx, actor);
    if (!findMeOffered(kioskSettingsOf(actor), body.kind, body.direction === 'out'))
      return SEE_DESK;
    if (body.direction === 'out') await requireInOut(ctx, actor);
    if ((await kioskLockState(ctx, actor)).state !== 'open') return { screen: 'locked' };
    await countKioskLookup(ctx, actor);
    await spendHourly(ctx, actor);
    const reserved = await reserveKioskMiss(ctx, actor);
    if (reserved.refused) return { screen: 'locked' };
    const sharedAt = await reserveSharedMiss(ctx, actor).catch(async (error) => {
      await refundKioskMiss(ctx, actor, reserved.at);
      throw error;
    });
    const out = body.direction === 'out';
    const ids = await candidateIds(ctx, actor, body);
    // Re-read each pass: an index row is a hint, the pass and the door's own rules decide. All
    // candidates are checked at once and the first screen's worth is kept.
    const found = new Map(
      (await passRowsByIds(ctx.env.DB, actor.orgId, actor.mode, ids)).map((p) => [p.id, p]),
    );
    const minors = await guardianPassIds(ctx.env.DB, actor.orgId, actor.mode, [...found.keys()]);
    const candidates = ids.flatMap((id) => {
      const pass = found.get(id);
      return pass && pass.status === 'active' && pass.removedAt === null && !minors.has(id)
        ? [pass]
        : [];
    });
    const verdicts = await Promise.all(
      candidates.map((pass) => admissibleOrNot(ctx, actor, pass.id, out)),
    );
    const rows = candidates.filter((_, i) => verdicts[i]).slice(0, MAX_ROWS);
    if (rows.length === 0) {
      await settleKioskMiss(ctx, actor, reserved.at);
      return SEE_DESK;
    }
    await refundKioskMiss(ctx, actor, reserved.at);
    await refundSharedMiss(ctx, actor, sharedAt);
    const handles = await issueHandles(
      ctx,
      actor,
      rows.map((r) => ({ passId: r.id, purpose: out ? 'leave' : 'find' })),
    );
    return {
      screen: 'choose',
      rows: rows.map((r, i) => ({
        handle: handles[i] ?? '',
        firstName: greetName(r),
        serialTail: serialTail(r.serial),
      })),
    };
  });
}
