import { DEFAULT_TIME_ZONE, resolveOrgTimeZone } from '../../../../shared/time-zone.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { getOrgSettings } from '../../settings/service.ts';
import { localDate, validZone } from '../../usage/periods.ts';
import { dataBlock } from '../model/prompt.ts';
import { type LoopRun, orgName } from './repo-loop.ts';

/**
 * The volatile half of the first user message (architecture 2c): the org's name, its time zone and
 * today's date there, and what the run targets. The name is member-written, so it travels as data.
 */
export async function orgZone(ctx: ServiceContext, orgId: string): Promise<string> {
  const wanted = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  return validZone(wanted) ? wanted : DEFAULT_TIME_ZONE;
}

export async function buildOrgContext(
  ctx: ServiceContext,
  orgId: string,
  run: LoopRun,
  images: readonly { name: string; width: number; height: number }[] = [],
): Promise<string> {
  const zone = await orgZone(ctx, orgId);
  const { y, m, d } = localDate(ctx.clock.now(), zone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    dataBlock('organisation', { name: await orgName(ctx.env.DB, orgId) }, 'other'),
    `Time zone: ${zone}`,
    `Today: ${y}-${pad(m)}-${pad(d)}`,
    `Run: ${run.kind}, target ${run.targetKind}`,
    ...images.map(
      (i) =>
        `Image ${i.name} (${i.width}x${i.height}) is attached; point an op at it with {"name":"${i.name}"}.`,
    ),
  ].join('\n');
}
