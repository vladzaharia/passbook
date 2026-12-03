import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { refuseCapped } from './approver-cap.ts';
import { approverGrantsSince, staticGrantsSince } from './repo-override.ts';
import { capChecks, STATIC_PER_DEVICE_PER_HOUR } from './repo-override-grant.ts';

export const HOUR_MS = 60 * 60_000;
export const DYNAMIC: readonly BadgeFactor[] = ['rolling', 'secure-nfc'];
const STATIC_FACTORS: readonly BadgeFactor[] = ['static', 'printed', 'basic-nfc'];

export const capsOf = (
  orgId: string,
  approverId: string,
  scannerId: string,
  factor: BadgeFactor,
  policy: { overrideBudgetPerHour: number },
  now: number,
) =>
  capChecks({
    orgId,
    approverId,
    scannerId,
    factor,
    budget: policy.overrideBudgetPerHour,
    since: now - HOUR_MS,
  });

export const overrideFactorRefusal = (): AppError =>
  new AppError('OVERRIDE_FACTOR', 403, 'Use a rolling code or a secure tag.');

/** The approver's hourly cap (D16) and the org's override budget. */
export async function checkCaps(
  ctx: ServiceContext,
  actor: ScanActor,
  approverId: string,
  budget: number,
  scannerId: string,
  factor: BadgeFactor,
): Promise<void> {
  const used = await approverGrantsSince(
    ctx.env.DB,
    actor.orgId,
    approverId,
    ctx.clock.now() - HOUR_MS,
  );
  if (used >= BADGE_LIMITS.approvalsPerHour) await refuseCapped(ctx, actor, { approverId, used });
  if (used >= budget) throw new AppError('OVERRIDE_LIMIT', 429, 'Too many overrides this hour.');
  // The owner's rule: a static credential is not reusable. Past the per-device cap only a dynamic factor grants.
  if (
    STATIC_FACTORS.includes(factor) &&
    (await staticGrantsSince(
      ctx.env.DB,
      actor.orgId,
      approverId,
      scannerId,
      ctx.clock.now() - HOUR_MS,
    )) >= STATIC_PER_DEVICE_PER_HOUR
  )
    throw overrideFactorRefusal();
}
