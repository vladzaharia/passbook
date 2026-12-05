import { periodFor, stepFor, stepStartMs } from '../../../shared/rolling-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { classifyApns } from '../delivery/push.ts';
import { wireTokens } from '../delivery/push-wire-token.ts';
import { type DeviceTarget, devicesForPass } from '../delivery/repo-devices.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { depsOf } from './deps.ts';
import {
  advanceApple,
  countFailures,
  dropGone,
  dueApple,
  stoppedDevices,
} from './repo-rolling-refresh.ts';

const PER_RUN = 500;
const MAX_FAILURES = 5;
const RETRY_MS = 5 * 60_000;
const APPLE_PERIOD_S = periodFor('A', 1800);

/**
 * Cron `passes.rolling_refresh`, each minute: pushes the Apple devices of up to 500 rolling passes whose
 * step is due, so Wallet fetches the code of the new step. A device that failed five pushes in a row waits
 * for its next fetch of the updated-serials list. Nothing is written per step except the pass's schedule
 * row and failed counts: no version, history, event or outbox row. A pass that errors is retried in five minutes.
 */
export async function refreshRollingApple(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const due = await dueApple(db, now, PER_RUN);
  if (due.length === 0) return;
  const stopped = await stoppedDevices(
    db,
    due.map((d) => d.passId),
    MAX_FAILURES,
  );
  const step = stepFor(now, APPLE_PERIOD_S);
  const nextAt = stepStartMs(step + 1, APPLE_PERIOD_S);
  const deps = depsOf(ctx.env);
  const counts = { pushed: 0, failed: 0, gone: 0, errors: 0, paused: 0 };
  for (const pass of due) {
    try {
      if (await isPreviewOnlyOrg(db, pass.orgId)) {
        if (!(await advanceApple(ctx, pass, step, nextAt))) counts.paused += 1;
        continue;
      }
      const identity = await deps.identities.byId(pass.identityId);
      const target = {
        passTypeIdentifier: identity.passTypeIdentifier,
        apnsBinding: identity.apnsBinding,
        teamIdentifier: identity.teamIdentifier,
        collapseId: pass.passId,
      };
      const skip = stopped.get(pass.passId);
      const devices = (
        await devicesForPass(db, pass.passId, pass.identityId, pass.credentialGeneration)
      ).filter((d) => !skip?.has(d.deviceId));
      if (devices.length > 0 && (await deps.apns.isAvailable(target))) {
        const byToken = new Map<string, DeviceTarget[]>();
        for (const device of devices)
          byToken.set(device.pushToken, [...(byToken.get(device.pushToken) ?? []), device]);
        const idOf = { id: pass.passId, orgId: pass.orgId, identityId: pass.identityId };
        const wireOf = await wireTokens(ctx, idOf, byToken);
        const results = await deps.apns.send(target, [...wireOf.keys()], now);
        const failed: string[] = [];
        const gone: DeviceTarget[] = [];
        for (const result of results) {
          const outcome = classifyApns(result);
          const group = wireOf.get(result.token) ?? [];
          if (outcome === 'ok') counts.pushed += group.length;
          else if (outcome === 'gone') gone.push(...group);
          else failed.push(...group.map((d) => d.deviceId));
        }
        counts.failed += failed.length;
        counts.gone += gone.length;
        await countFailures(db, pass.passId, failed);
        await dropGone(db, pass.passId, pass.credentialGeneration, gone);
      }
      if (!(await advanceApple(ctx, pass, step, nextAt))) counts.paused += 1;
    } catch (error) {
      counts.errors += 1;
      ctx.log.error('passes.rolling_refresh_pass', {
        code: 'ROLLING_REFRESH_FAILED',
        orgId: pass.orgId,
        passId: pass.passId,
        error,
      });
      await advanceApple(ctx, pass, step - 1, now + RETRY_MS).catch((retryError) =>
        ctx.log.error('passes.rolling_refresh_retry', {
          code: 'ROLLING_REFRESH_RETRY_FAILED',
          orgId: pass.orgId,
          passId: pass.passId,
          error: retryError,
        }),
      );
    }
  }
  ctx.log.info('passes.rolling_refresh', { due: due.length, ...counts });
}
