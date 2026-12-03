import { localDate, startOfDay } from '../../../shared/zoned.ts';
import { bump } from '../../platform/counters.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';

const HOUR = 3_600_000;
const PER_HOST_HOUR = 20;
const PER_ORG_HOUR = 200;
const PER_ORG_DAY = 1000;
const LABEL = 'kiosk-host-notice.v1';

/**
 * Claims one arrival mail: 1 per pass per day in the org's time zone, 20 per host an hour.
 * The host is a keyed digest of the address, so no address sits in the counters table.
 * False means over a cap: no mail goes.
 */
export async function claimHostNotice(
  ctx: ServiceContext,
  q: { orgId: string; passId: string; address: string },
): Promise<boolean> {
  const now = ctx.clock.now();
  const zone = await readOrgTimeZone(ctx.env.DB, q.orgId);
  const day = startOfDay(localDate(now, zone), zone);
  if ((await bump(ctx.env.DB, `kiosk:hostnotice:pass:${q.passId}`, day)) > 1) return false;
  // The whole org, every kiosk together: many passes with many addresses cannot make the org a mail relay.
  const orgDay = await bump(ctx.env.DB, `kiosk:hostnotice:org:d:${q.orgId}`, day);
  const orgHour = await bump(ctx.env.DB, `kiosk:hostnotice:org:h:${q.orgId}`, now - (now % HOUR));
  if (orgDay > PER_ORG_DAY || orgHour > PER_ORG_HOUR) return false;
  const host = await keyedDigest(ctx.env, LABEL, `${q.orgId}\n${q.address}`);
  const hour = now - (now % HOUR);
  return (await bump(ctx.env.DB, `kiosk:hostnotice:host:${host}`, hour)) <= PER_HOST_HOUR;
}
