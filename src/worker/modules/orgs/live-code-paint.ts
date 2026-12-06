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
): Promise<LivePaint | null> {
  const [settings, entitlements] = await Promise.all([
    getOrgSettings(ctx, orgId),
    entitlementsOf(ctx, orgId),
  ]);
  const setting = settings['branding.liveCode'];
  const entitled = isEntitled(entitlements, 'brand.liveCode');
  if (setting !== 'brand' || !entitled) return null;
  const { accent } = await orgBrandOf(ctx, orgId, brandId);
  const resolve = (theme: 'light' | 'dark') => liveCodePaint({ setting, entitled, accent, theme });
  const light = resolve('light');
  const dark = resolve('dark');
  if (light.mode !== 'brand' && dark.mode !== 'brand') return null;
  return {
    light: { ring: [...light.ring] as [string, string, string], head: light.head },
    dark: { ring: [...dark.ring] as [string, string, string], head: dark.head },
  };
}
