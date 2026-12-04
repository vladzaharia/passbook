import type { ServiceContext } from '../../platform/service-context.ts';
import { runDailyApnsProbes } from './apns-probe.ts';
import { listAppleCalls } from './asc-ledger.ts';
import { runDailyIdentityChecks } from './check.ts';

export async function dailyIdentities(ctx: ServiceContext): Promise<void> {
  await runDailyIdentityChecks(ctx);
}

export async function dailyApnsProbe(ctx: ServiceContext): Promise<void> {
  await runDailyApnsProbes(ctx);
}

const DAY = 86_400_000;

/** A read-only call keeps the idle provisioner's tail heartbeat fresh for the alerts check. */
export async function dailyProvisionerBeat(ctx: ServiceContext): Promise<void> {
  try {
    await listAppleCalls(ctx.env, ctx.clock.now() - DAY);
  } catch {
    ctx.log.error('identities.provisioner_beat_failed', { code: 'PROVISIONER_BEAT_FAILED' });
  }
}
