import type { Hono } from 'hono';
import { appLinkRoutes } from './modules/app-links/routes.ts';
import { appleRoutes } from './modules/apple/routes.ts';
import { bundlePublicRoutes } from './modules/bundles/public-routes.ts';
import { unsubscribeRoutes } from './modules/delivery/routes-unsubscribe.ts';
import { developerPortalRoutes } from './modules/developer/portal.ts';
import { joinPublicRoutes } from './modules/join/routes-public.ts';
import { marketingRoutes } from './modules/marketing/routes.ts';
import { marketingPageRoutes } from './modules/marketing/routes-pages.ts';
import { tagPageRoutes } from './modules/nfc/tag-page.ts';
import { brandAssetRoutes } from './modules/orgs/brand-assets.ts';
import { printClaimPageRoutes, printClaimRoutes } from './modules/prints/routes-claims.ts';
import { handoffRoutes } from './modules/public/handoff-routes.ts';
import { publicRoutes } from './modules/public/routes.ts';
import { previewRoutes } from './modules/public/routes-preview.ts';
import { scanShellSwRoutes } from './modules/scan/routes-shell-sw.ts';
import { walletImageRoutes } from './modules/wallet-providers/routes-assets.ts';
import { samsungCallbackRoutes } from './modules/wallet-providers/routes-callbacks.ts';
import { googleCallbackRoutes } from './modules/wallet-providers/routes-google-callbacks.ts';
import { walletOfferRoutes } from './modules/wallet-providers/routes-offers.ts';
import { devicePassPublicRoutes } from './modules/workbench/routes-device-pass-public.ts';
import type { AppBindings } from './platform/context.ts';

type Mount = readonly [path: string, routes: Hono<AppBindings>];

/**
 * Unauthenticated and holder-facing pages; the marketing catch-all stays last. Mount order sets the order of the OpenAPI components, so the groups interleave with the
 * other files as listed in app.ts. Append a line to the group it belongs with.
 */
export const publicMounts: readonly (readonly Mount[])[] = [
  [
    ['/t', tagPageRoutes],
    ['/.well-known', appLinkRoutes],
    ['/wallet/v1/google', googleCallbackRoutes],
    ['/wallet/v1/samsung', samsungCallbackRoutes],
    ['/wallet/v1', appleRoutes],
    ['/scan', scanShellSwRoutes],
    ['/d', devicePassPublicRoutes],
    ['/p', walletOfferRoutes],
    ['/w/i', walletImageRoutes],
    ['/brand', brandAssetRoutes],
    ['/p', publicRoutes],
    ['/preview', previewRoutes],
    ['/b', bundlePublicRoutes],
    ['/j', joinPublicRoutes],
    ['/u', unsubscribeRoutes],
    ['/h', handoffRoutes],
    ['/a', printClaimPageRoutes],
    ['/api/v1/public/print-claims', printClaimRoutes],
  ],
  [
    ['/developers', developerPortalRoutes],
    ['/access', marketingRoutes],
    ['/', marketingPageRoutes],
  ],
];
