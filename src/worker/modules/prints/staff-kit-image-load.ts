import type { ServiceContext } from '../../platform/service-context.ts';
import { shownLogoKey } from '../orgs/brand.ts';
import { readCapped } from './pdf-images.ts';
import { MAX_IMAGE_BYTES } from './pdf-png.ts';
import { KitImage } from './staff-kit-image.ts';

/** The org's logo as holder pages show it, or null when it has none, is not a PNG or is too large. */
export async function kitLogoOf(ctx: ServiceContext, orgId: string): Promise<KitImage | null> {
  const shown = await shownLogoKey(ctx, orgId);
  if (!shown) return null;
  const obj = await ctx.env.BUCKET.get(shown.key);
  if (!obj) return null;
  const bytes = await readCapped(obj.body, MAX_IMAGE_BYTES);
  return bytes ? new KitImage(shown.sha, bytes) : null;
}
