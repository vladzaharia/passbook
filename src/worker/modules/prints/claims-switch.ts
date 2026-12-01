import type { ServiceContext } from '../../platform/service-context.ts';
import { getPlatformSettings } from '../settings/service.ts';

/** The platform kill switch for add to phone. Off by default: with it off no claim is taken and no claim code is drawn. */
export async function claimsEnabled(ctx: ServiceContext): Promise<boolean> {
  return (await getPlatformSettings(ctx))['print.claims.enabled'] === true;
}
