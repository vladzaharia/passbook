import { z } from 'zod';
import { PKPASSES_CONTENT_TYPE } from '../../../passkit/index.ts';
import {
  PublicBundleAssetParamSchema,
  PublicBundleParamSchema,
  PublicBundlePassParamSchema,
} from '../../../shared/contracts/bundles.ts';
import { BUNDLE_DOOR_SCRIPT } from '../../../shared/pass-offline.ts';
import { AppError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import {
  ASSET_MISSES_PER_MINUTE,
  assetBucket,
  gateMisses,
  rateLimit,
} from '../../platform/rate-limit.ts';
import { errorSeen } from '../../ssr/error-response.ts';
import { requestTheme } from '../../ssr/head.ts';
import { renderNotFoundPage } from '../../ssr/pass-page.tsx';
import {
  PRESENTATION_HEADERS,
  presentationHeaders,
  renderPresentationPage,
} from '../../ssr/presentation-page.tsx';
import { appleFileGate, recordCopy } from '../channels/gate.ts';
import { gateLiveView } from '../passes/holder-code.ts';
import { svc } from '../passes/http.ts';
import { serveCurrentPassFile } from '../passes/timed-variant.ts';
import { presentationForPass } from '../public/presentation.ts';
import { EMAILED } from '../public/routes.ts';
import { isTokenShape, openPublicAsset } from '../public/service.ts';
import { registerBundleCode } from './public-code.ts';
import { recordAppleDelivery } from './public-copy.ts';
import { registerMemberPage } from './public-member.ts';
import { registerBundlePage } from './public-page.ts';
import {
  addablePass,
  assertBundleMember,
  assertBundleMembers,
  bundleArchive,
  bundleForToken,
  bundlePass,
  fenceBundleStream,
  recordBundleEvents,
} from './public-service.ts';
import { registerBundleGoogleRoute } from './public-wallet.ts';
import { bundleSwRoutes } from './routes-sw.ts';
import { bundleWalletLocation } from './wallet-links.ts';

/** /b: bearer-link bundle page, its .pkpasses and per-pass files. No sign-in. */
export const bundlePublicRoutes = createRouter();
// Registered first, so the /:token limits below never see /sw.js.
bundlePublicRoutes.route('/', bundleSwRoutes);
// Valid assets are limited per token and network prefix; a prefix's misses are counted and, past
// a threshold, refused before any lookup.
bundlePublicRoutes.use('/:token/:passId/assets/*', gateMisses(ASSET_MISSES_PER_MINUTE));
bundlePublicRoutes.use(
  '/:token/:passId/assets/*',
  rateLimit('RL_PUBLIC_ASSET', (c) => assetBucket(c, isTokenShape)),
);
bundlePublicRoutes.use('/:token', rateLimit('RL_PUBLIC'));
bundlePublicRoutes.use('/:token/passes.pkpasses', rateLimit('RL_PUBLIC'));
// The member page's limit; the archive path matches this pattern too and has its own, so skip it.
const memberLimit = rateLimit('RL_PUBLIC');
bundlePublicRoutes.use('/:token/:passId', (c, next) =>
  c.req.param('passId') === 'passes.pkpasses' ? next() : memberLimit(c, next),
);
bundlePublicRoutes.use('/:token/:passId/pass.pkpass', rateLimit('RL_PUBLIC'));
bundlePublicRoutes.use('/:token/:passId/barcode', rateLimit('RL_PUBLIC'));
bundlePublicRoutes.use('/:token/:passId/wallet/:provider', rateLimit('RL_PUBLIC'));

registerBundlePage(bundlePublicRoutes);

register(
  bundlePublicRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}/passes.pkpasses',
    summary: 'Every addable pass of the bundle as one .pkpasses',
    params: PublicBundleParamSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const bundle = await bundleForToken(ctx, c.req.valid('param').token);
    const archive = await bundleArchive(ctx, bundle);
    try {
      await recordBundleEvents(ctx, bundle, 'bundle.downloaded', archive.passIds);
      await assertBundleMembers(ctx, bundle, archive.passes);
      await recordAppleDelivery(ctx, archive.passes);
    } catch (error) {
      await archive.body.cancel();
      throw error;
    }
    return new Response(archive.body, {
      headers: {
        'content-type': PKPASSES_CONTENT_TYPE,
        'content-disposition': 'attachment; filename="passes.pkpasses"',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  },
);

register(
  bundlePublicRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}/{passId}/pass.pkpass',
    summary: 'One pass of the bundle',
    params: PublicBundlePassParamSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const p = c.req.valid('param');
    const bundle = await bundleForToken(ctx, p.token);
    const pass = await addablePass(ctx, bundle, p.passId);
    await appleFileGate(ctx, pass);
    const response = await serveCurrentPassFile(ctx, pass, c.req.raw);
    try {
      await assertBundleMember(ctx, bundle, pass);
      if (response.status === 200) {
        await recordBundleEvents(ctx, bundle, 'bundle.downloaded', [pass.id]);
        await recordAppleDelivery(ctx, [pass]);
      }
      await assertBundleMember(ctx, bundle, pass);
    } catch (error) {
      await response.body?.cancel();
      throw error;
    }
    return response.body
      ? new Response(fenceBundleStream(ctx, bundle, [pass], response.body, false), response)
      : response;
  },
);

register(
  bundlePublicRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}/{passId}/wallet/{provider}',
    summary: 'Add one pass of the bundle to a native wallet',
    params: PublicBundlePassParamSchema.extend({ provider: z.enum(['google', 'samsung']) }),
    status: 302,
  },
  async (c) => {
    const p = c.req.valid('param');
    const bundle = await bundleForToken(svc(c), p.token);
    const location = await bundleWalletLocation(svc(c), bundle, p.passId, p.provider);
    return new Response(null, {
      status: 302,
      headers: {
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer',
        'x-robots-tag': 'noindex, nofollow',
        location,
      },
    });
  },
);

register(
  bundlePublicRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}/{passId}/barcode',
    summary: 'Present one pass barcode of the bundle',
    params: PublicBundlePassParamSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const theme = requestTheme(c);
    try {
      const p = c.req.valid('param');
      const bundle = await bundleForToken(ctx, p.token);
      const pass = await addablePass(ctx, bundle, p.passId);
      const { view: model, rolling } = await gateLiveView(
        ctx,
        pass,
        await presentationForPass(ctx, pass),
        { withholdLinked: false },
      );
      const html = renderPresentationPage({
        ...model,
        backHref: `/b/${p.token}/${pass.id}`,
        offline: true,
        doorScript: BUNDLE_DOOR_SCRIPT,
        nonce: c.var.nonce,
        theme,
      });
      await assertBundleMember(ctx, bundle, pass);
      ctx.waitUntil(recordCopy(ctx, pass, 'mobile'));
      return new Response(html, { headers: presentationHeaders(model.expiresAt, rolling) });
    } catch (error) {
      if (error instanceof AppError && error.status === 404) {
        return new Response(
          renderNotFoundPage(c.var.nonce, theme, { what: 'bundle', ...errorSeen(c) }),
          {
            status: 404,
            headers: PRESENTATION_HEADERS,
          },
        );
      }
      throw error;
    }
  },
);

register(
  bundlePublicRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}/{passId}/assets/{name}',
    summary: 'Pass image',
    params: PublicBundleAssetParamSchema,
  },
  async (c) => {
    const p = c.req.valid('param');
    const ctx = svc(c);
    const bundle = await bundleForToken(ctx, p.token);
    const pass = await bundlePass(ctx, bundle, p.passId);
    const asset = await openPublicAsset(ctx, pass, p.name);
    try {
      await assertBundleMember(ctx, bundle, pass);
    } catch (error) {
      await asset.body.cancel();
      throw error;
    }
    const headers = {
      'content-type': 'image/png',
      etag: asset.etag,
      // Member photos are personal and a revoked link must stop serving them, as on /p/*/assets.
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      ...(EMAILED.test(p.name) ? { 'cross-origin-resource-policy': 'cross-origin' } : {}),
    };
    if (c.req.header('if-none-match') === asset.etag) {
      await asset.body.cancel();
      return new Response(null, { status: 304, headers });
    }
    return new Response(fenceBundleStream(ctx, bundle, [pass], asset.body, false), { headers });
  },
);

registerBundleCode(bundlePublicRoutes);
registerMemberPage(bundlePublicRoutes);
registerBundleGoogleRoute(bundlePublicRoutes);
