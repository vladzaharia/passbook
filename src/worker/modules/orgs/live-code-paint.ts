import type { LivePaint } from '../../../shared/contracts/rolling-wallets.ts';
import { liveCodePaint } from '../../../shared/live-code-brand.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { orgBrandOf } from './brand.ts';

/**
 * The org's LiveCode colours for holder pages, or null for Foil Run. The server decides: the
 * `branding.liveCode` setting says 'brand' and the plan includes `brand.liveCode`. A stored 'brand'
 * without the plan stays stored and renders Foil Run.
 */
export async function orgLiveCodePaint(
  ctx: ServiceContext,
  orgId: string,
  brandId?: string | null,
  /** The accent the caller already loaded for this org and brand: no second brand read. */
  known?: string | null,
): Promise<LivePaint | null> {
  // The setting is the cheap gate: most orgs stay on Foil Run and stop after one read.
  const setting = (await getOrgSettings(ctx, orgId))['branding.liveCode'];
  if (setting !== 'brand') return null;
  const entitled = isEntitled(await entitlementsOf(ctx, orgId), 'brand.liveCode');
  if (!entitled) return null;
  const accent = known !== undefined ? known : (await orgBrandOf(ctx, orgId, brandId)).accent;
  const resolve = (theme: 'light' | 'dark') => liveCodePaint({ setting, entitled, accent, theme });
  const light = resolve('light');
  const dark = resolve('dark');
  if (light.mode !== 'brand' && dark.mode !== 'brand') return null;
  return {
    light: { ring: [...light.ring] as [string, string, string], head: light.head },
    dark: { ring: [...dark.ring] as [string, string, string], head: dark.head },
  };
}
