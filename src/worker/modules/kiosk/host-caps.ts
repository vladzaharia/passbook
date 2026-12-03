import { localDate, startOfDay } from '../../../shared/zoned.ts';
import { bump } from '../../platform/counters.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const HOUR = 3_600_000;
const PER_HOST_HOUR = 20;
const LABEL = 'kiosk-host-notice.v1';

/**
 * Claims one arrival mail: 1 per pass per local day (org or session zone), 20 per host an hour.
 * The host is a keyed digest of the address, so no address sits in the counters table.
 * False means over a cap: no mail goes.
 */
export async function claimHostNotice(
  ctx: ServiceContext,
  q: { orgId: string; passId: string; address: string; zone: string },
): Promise<boolean> {
  const now = ctx.clock.now();
  const day = startOfDay(localDate(now, q.zone), q.zone);
  if ((await bump(ctx.env.DB, `kiosk:hostnotice:pass:${q.passId}`, day)) > 1) return false;
  const host = await keyedDigest(ctx.env, LABEL, `${q.orgId}\n${q.address}`);
  const hour = now - (now % HOUR);
  return (await bump(ctx.env.DB, `kiosk:hostnotice:host:${host}`, hour)) <= PER_HOST_HOUR;
}
