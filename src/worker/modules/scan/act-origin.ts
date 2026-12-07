import { IDENTIFY_ORIGIN_WINDOW_MS } from '../../../shared/contracts/scan-identify.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import type { RollingChannel } from '../../../shared/rolling-code.ts';
import { type Check, exactlyOne } from '../../platform/authority-checks.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ActRequest, ActRequestInput } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { type OriginRow, readOriginRow } from './repo-identify.ts';
import { raiseMark, rollingSeedCheck, rollingStepCheck } from './repo-rolling-marks.ts';
import { SCAN_COMMIT_TABLES } from './scan-write-grant.ts';

/** The identify a "Check in now" act is bound to, as read before the claim. */
export interface IdentifyOrigin {
  id: string;
  passId: string;
  /** The rolling read behind it: the check-in raises this channel's mark at this step, once. */
  rolling: { channel: RollingChannel; step: number; handleRef: string } | null;
}

export const identifyOriginRefused = () =>
  new ConflictError(SCAN_IDENTIFY_COPY.errors.IDENTIFY_ORIGIN, 'IDENTIFY_ORIGIN');

/**
 * An identify binds an act only when it is this org's, this mode's and this device's, identified this pass,
 * is under 120 s old and is not used. A code or a tag never carries an origin.
 */
export function boundOrigin(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ActRequestInput,
  row: OriginRow | null,
): IdentifyOrigin | null {
  if (!request.origin) return null;
  const input = request.input;
  // Any other action than a check-in is refused where the act resolves it (`act-check-in.ts`).
  if (!('passId' in input) || 'tag' in input) throw identifyOriginRefused();
  if (
    !row ||
    row.actor_key !== actor.actorKey ||
    row.outcome !== 'identified' ||
    row.pass_id !== input.passId
  )
    throw identifyOriginRefused();
  // A retry of the key that used it is a replay, whatever the age.
  if (row.own === 1) return null;
  if (row.used_scan_id !== null || ctx.clock.now() - row.at > IDENTIFY_ORIGIN_WINDOW_MS)
    throw identifyOriginRefused();
  const rolling =
    row.rolling_step !== null && row.rolling_channel !== null && row.rolling_handle_ref !== null
      ? { channel: row.rolling_channel, step: row.rolling_step, handleRef: row.rolling_handle_ref }
      : null;
  return { id: row.id, passId: row.pass_id, rolling };
}

/** What the check-in grant takes from the binding: its checks after `checks`, the tables it writes, and a lost race as `IDENTIFY_ORIGIN`. */
export function originOpts(req: ActRequest, checks: Check[]) {
  const o = req.identified;
  const extra = req.onWinTables ?? [];
  if (!o) return { checks, tables: [...SCAN_COMMIT_TABLES, ...extra] };
  return {
    checks: [
      ...checks,
      exactlyOne('scan_identifies', { id: o.id, used_scan_id: null }, undefined, 'stale'),
      ...(o.rolling
        ? [
            rollingSeedCheck(o.passId, o.rolling.handleRef),
            rollingStepCheck(o.passId, o.rolling.channel, o.rolling.step),
          ]
        : []),
    ],
    tables: [...SCAN_COMMIT_TABLES, 'scan_identifies', 'pass_rolling_marks', ...extra],
    codes: { stale: 'IDENTIFY_ORIGIN' } as const,
  };
}

/** The act's own hook, then, only while the scan won: the identify is used, the scan names it, a rolling read raises its mark once (a lost scan spends no step). */
export function originOnWin(req: ActRequest): ActRequest['onWin'] {
  const o = req.identified;
  if (!o) return req.onWin;
  return (g, scanId, won) => {
    req.onWin?.(g, scanId, won);
    g.update('scan_identifies', {
      set: { used_scan_id: scanId },
      where: { id: o.id, used_scan_id: null },
      when: won,
    });
    g.update('scans', { set: { identify_id: o.id }, where: { id: scanId }, when: won });
    if (o.rolling) raiseMark(g, o.passId, o.rolling.channel, o.rolling.step, won);
  };
}

/** The ledger row an act names; rides the act's first `Promise.all`. */
export const readOrigin = (ctx: ServiceContext, actor: ScanActor, request: ActRequestInput) =>
  request.origin
    ? readOriginRow(ctx.env.DB, actor, request.idempotencyKey, request.origin.identifyId)
    : Promise.resolve(null);
