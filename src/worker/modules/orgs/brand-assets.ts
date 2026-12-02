import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { rateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { brandImageKey } from '../brands/images.ts';
import { getBrand } from '../brands/repo.ts';
import { brandOwnLogo, shownLogoKey } from './brand.ts';
import { requireOrg } from './service.ts';

/**
 * Mount at /brand. Org web logos for holder pages and emails, without a session. Content-addressed:
 * the path names the org and the PNG's digest, and only that org's own key is ever read, so one
 * org's path never serves another's file. Nothing else is stored under this prefix.
 */
export const brandAssetRoutes = createRouter();
brandAssetRoutes.use('*', rateLimit('RL_PUBLIC_ASSET'));

/** An org that does not exist serves nothing; any other failure is real. */
const goneOrThrow = (error: unknown) => {
  if (error instanceof NotFoundError) return null;
  throw error;
};

const FILE = /^([0-9a-f]{64})\.png$/;

const IMAGE_HEADERS = (sha: string, size: number) => ({
  'content-type': 'image/png',
  'content-length': String(size),
  'cache-control': 'public, max-age=31536000, immutable',
  etag: `"${sha}"`,
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'",
  // Mail clients and other pages embed it; it is a public, content-addressed logo.
  'cross-origin-resource-policy': 'cross-origin',
});

register(
  brandAssetRoutes,
  'public',
  {
    method: 'get',
    path: '/{orgId}/{file}',
    summary: 'An organization web logo',
    params: z.object({ orgId: IdSchema, file: z.string().max(80) }),
    status: 200,
  },
  async (c) => {
    const { orgId, file } = c.req.valid('param');
    const sha = FILE.exec(file)?.[1];
    // Only the logo the org shows now, and only while the org is active: never a staged or replaced file.
    const shown = sha ? await shownLogoKey(serviceContext(c), orgId).catch(goneOrThrow) : null;
    const object = shown && shown.sha === sha ? await c.env.BUCKET.get(shown.key) : null;
    if (!sha || !object) throw new NotFoundError('Image not found.', 'BRAND_IMAGE_NOT_FOUND');
    return new Response(object.body, { headers: IMAGE_HEADERS(sha, object.size) });
  },
);

register(
  brandAssetRoutes,
  'public',
  {
    method: 'get',
    path: '/{orgId}/{brandId}/{file}',
    summary: 'A brand logo',
    params: z.object({ orgId: IdSchema, brandId: IdSchema, file: z.string().max(80) }),
    status: 200,
  },
  async (c) => {
    const { orgId, brandId, file } = c.req.valid('param');
    const sha = FILE.exec(file)?.[1];
    const ctx = serviceContext(c);
    // Only the logo the brand shows now, and only while the org is active (an archived brand keeps its look).
    const org = sha ? await requireOrg(ctx, orgId).catch(goneOrThrow) : null;
    const brand = org?.status === 'active' ? await getBrand(c.env.DB, orgId, brandId) : null;
    const logo = brand ? brandOwnLogo(brand.branding) : null;
    const object =
      logo?.storageVersion && logo.sha === sha
        ? await c.env.BUCKET.get(brandImageKey(orgId, brandId, 'logo', 3, logo.storageVersion))
        : null;
    if (!sha || !object) throw new NotFoundError('Image not found.', 'BRAND_IMAGE_NOT_FOUND');
    return new Response(object.body, { headers: IMAGE_HEADERS(sha, object.size) });
  },
);
