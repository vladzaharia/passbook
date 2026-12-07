import type { ScanCard, ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';
import type { ActRequest } from './act-claim.ts';
import { finishStop, type StopContext } from './act-stop.ts';
import { scanValueOf } from './act-value-result.ts';
import { localDayStart } from './counts.ts';
import {
  amountOf,
  appliedAmount,
  movesAmount,
  ScanEffectStop,
  schemaOf,
  type ValueEffect,
  valueEffect,
} from './effects-value.ts';
import type { ScanActor } from './guard.ts';
import { amountUsedSince } from './repo-scan-amount.ts';
import { dailyAmountCheck } from './repo-scan-checks.ts';
import type { Found, Stop } from './resolve.ts';
import { resolveOutcome } from './resolve-outcome.ts';
import type { StopAuthority } from './scan-stop-authority.ts';

/**
 * The maximum of a release waiting to reissue the pass, when it is lower than the pass's own: an
 * add or a set never takes the count above what the next version accepts.
 */
export async function pendingCap(
  ctx: ServiceContext,
  found: Found,
  action: ResolvedScanAction,
): Promise<number | undefined> {
  if ((action.kind !== 'add' && action.kind !== 'set') || !action.input) return undefined;
  const { pass } = found;
  // The release the evaluation found current is already known: only a different one needs a read.
  if (found.activeVersion === pass.templateVersion) return undefined;
  const head = { version: found.activeVersion };
  try {
    const next = await resolveTemplate(ctx, pass.orgId, pass.templateId, head.version);
    const max = schemaOf(next.manifest, action.input)?.maximum;
    return typeof max === 'number' ? max : undefined;
  } catch (error) {
    if (error instanceof AppError) return undefined;
    throw error;
  }
}

/**
 * What stops a value action before anything is reserved or written: a connection's input, the
 * scanner's daily amount, a balance that is short or a card that is full. Null when it can apply.
 */
export async function valueRefusal(
  ctx: ServiceContext,
  actor: ScanActor,
  found: Found,
  action: ResolvedScanAction,
  req: ActRequest,
): Promise<ScanEffectStop | null> {
  const { pass } = found;
  if (action.input && pass.fieldSources[action.input] === 'connection' && !action.allowOnConnected)
    return new ScanEffectStop('managed_elsewhere');
  const limit = actor.settings.dailyAmount;
  if (limit != null && (action.kind === 'add' || action.kind === 'take')) {
    const used = await amountUsedSince(
      ctx.env.DB,
      actor,
      localDayStart(ctx.clock.now(), actor.timeZone),
    );
    // Summed amounts carry float residue: compare at a millionth.
    if (Math.round((used + amountOf(action, req.amount)) * 1e6) / 1e6 > limit)
      return new ScanEffectStop('limit_reached');
  }
  try {
    const effect = valueEffect(
      action,
      found.template.manifest,
      pass,
      { amount: req.amount, value: req.value },
      await pendingCap(ctx, found, action),
    );
    // A set on a number moves an amount too: it spends the daily amount like an add or a take.
    if (limit != null && action.kind === 'set' && movesAmount(action, effect.after)) {
      const used = await amountUsedSince(
        ctx.env.DB,
        actor,
        localDayStart(ctx.clock.now(), actor.timeZone),
      );
      if (Math.round((used + appliedAmount(effect)) * 1e6) / 1e6 > limit)
        return new ScanEffectStop('limit_reached');
    }
    return null;
  } catch (error) {
    if (error instanceof ScanEffectStop) return error;
    throw error;
  }
}

/** The card as it stands now, read like a resolve (no scan row). Null when it cannot be read. */
async function freshCard(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
): Promise<ScanCard | null> {
  try {
    const { outcome } = await resolveOutcome(ctx, actor, {
      idempotencyKey: req.idempotencyKey,
      input: req.input,
      clientTs: req.clientTs,
      ...(req.dayStart !== undefined ? { dayStart: req.dayStart } : {}),
      ...(req.scope ? { scope: req.scope } : {}),
    });
    return outcome.kind === 'ready' ? outcome.card : null;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.warn('scan.fresh_card_failed', { code: error.code });
    return null;
  }
}

/** Close the claimed scan with the stop: a refusal, or the heads-up of a card that moved (with the card it is now). */
export async function finishEffectStop(
  s: StopContext,
  found: Found,
  action: ResolvedScanAction,
  stop: ScanEffectStop,
  authority: StopAuthority,
  req: ActRequest,
): Promise<ScanOutcome> {
  const reason = stop.reason;
  const refusal: Stop = {
    stop: true,
    source: 'gate',
    kind: reason === 'stale' ? 'heads_up' : 'refused',
    reason,
    pass: found.pass,
    ref: found.ref,
    at: null,
    flags: [],
    found,
    hard: true,
  };
  const scanned =
    stop.have === null ? null : scanValueOf(s.ctx, found, s.actor, action, stop.have, stop.have);
  const have =
    scanned && reason === 'no_balance'
      ? { ...scanned, need: amountOf(action, req.amount) }
      : scanned;
  const outcome = await finishStop(s, refusal, authority);
  const card = reason === 'stale' ? await freshCard(s.ctx, s.actor, req) : null;
  return { ...outcome, value: have, ...(card ? { card } : {}) };
}

/** The day's amount the actor may move: the check the commit repeats for what this scan applies. */
export function dailyLimitChecks(
  ctx: ServiceContext,
  actor: ScanActor,
  action: ResolvedScanAction,
  effect: ValueEffect | undefined,
) {
  const limit = actor.settings.dailyAmount;
  const applied = effect ? appliedAmount(effect) : 0;
  return limit != null && applied > 0 && effect && movesAmount(action, effect.after)
    ? [
        dailyAmountCheck(
          actor.actorKey,
          localDayStart(ctx.clock.now(), actor.timeZone),
          applied,
          limit,
        ),
      ]
    : [];
}
