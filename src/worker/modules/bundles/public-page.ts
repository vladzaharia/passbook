import { PublicBundleParamSchema } from '../../../shared/contracts/bundles.ts';
import { passDevice } from '../../../shared/device.ts';
import { baseUrl } from '../../platform/env.ts';
import { AppError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { renderBundlePage } from '../../ssr/bundle-page.tsx';
import { errorSeen } from '../../ssr/error-response.ts';
import { requestTheme } from '../../ssr/head.ts';
import { renderNotFoundPage } from '../../ssr/pass-page.tsx';
import { orgBrandOf } from '../orgs/brand.ts';
import { svc } from '../passes/http.ts';
import { holderZone } from '../public/holder-zone.ts';
import { langOf, PAGE_HEADERS } from '../public/routes.ts';
import { supportContacts } from '../public/service.ts';
import { bundleBrandId } from './brand.ts';
import { bundleItems } from './public-items.ts';
import {
  assertBundleMembers,
  bundleForToken,
  bundleMembers,
  recordBundleEvents,
} from './public-service.ts';
import { bundleWalletProvidersMany, googleBundleParts } from './wallet-links.ts';

export function registerBundlePage(router: ReturnType<typeof createRouter>): void {
  register(
    router,
    'public',
    {
      method: 'get',
      path: '/{token}',
      summary: 'Bundle page (server-rendered HTML)',
      params: PublicBundleParamSchema,
    },
    async (c) => {
      const ctx = svc(c);
      const nonce = c.var.nonce;
      const theme = requestTheme(c);
      try {
        const { token } = c.req.valid('param');
        const bundle = await bundleForToken(ctx, token);
        const members = await bundleMembers(ctx, bundle);
        const lang = langOf(c.req.header('accept-language'));
        const zone = await holderZone(ctx, bundle.org_id);
        const now = new Date(ctx.clock.now());
        const wallets = await bundleWalletProvidersMany(
          ctx,
          members.map(({ pass }) => pass),
        );
        const items = bundleItems(token, members, wallets, { lang, now, zone });
        const brandId = bundleBrandId(members.map((m) => m.pass));
        const org = members[0]?.model.orgName ?? '';
        const html = renderBundlePage({
          nonce,
          theme,
          orgName: items[0]?.view.organizationName || org,
          orgLabel: org,
          brand: await orgBrandOf(ctx, bundle.org_id, brandId),
          name: bundle.name,
          mode: bundle.mode,
          items,
          addAllHref: `/b/${token}/passes.pkpasses`,
          googleAllHrefs: Array.from(
            {
              length: googleBundleParts(
                items.filter(
                  (i) =>
                    i.state === 'active' && i.walletOffers?.some((w) => w.provider === 'google'),
                ).length,
              ),
            },
            (_, part) => `/b/${token}/wallet/google?part=${part}`,
          ),
          publicUrl: `${baseUrl(c.env)}/b/${token}`,
          device: passDevice(c.req.header('user-agent')),
          support: await supportContacts(ctx, bundle.org_id, brandId),
        });
        await assertBundleMembers(
          ctx,
          bundle,
          members.map((member) => member.pass),
        );
        ctx.waitUntil(
          recordBundleEvents(
            ctx,
            bundle,
            'bundle.opened',
            members.map((m) => m.pass.id),
          ),
        );
        return new Response(html, { headers: PAGE_HEADERS });
      } catch (error) {
        if (error instanceof AppError && error.status === 404)
          return new Response(
            renderNotFoundPage(nonce, theme, { what: 'bundle', ...errorSeen(c) }),
            {
              status: 404,
              headers: PAGE_HEADERS,
            },
          );
        throw error;
      }
    },
  );
}
