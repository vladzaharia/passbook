import type { Context } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import { envString } from '../../platform/env.ts';
import { createRouter } from '../../platform/openapi.ts';
import { androidAssetLinks, appleAssociation } from './documents.ts';

/**
 * /.well-known: the app association files. Served as plain JSON with no redirect, on the canonical
 * host only, and 404 while the variable that feeds them is empty.
 */
export const appLinkRoutes = createRouter();

function serve(c: Context<AppBindings>, document: object | null) {
  const canonical = new URL(c.env.PUBLIC_BASE_URL).host;
  if (!document || new URL(c.req.url).host !== canonical) return c.notFound();
  return c.body(JSON.stringify(document), 200, {
    'content-type': 'application/json',
    'cache-control': 'public, max-age=3600',
  });
}

appLinkRoutes.get('/apple-app-site-association', (c) =>
  serve(c, appleAssociation(envString(c.env, 'APP_LINK_IOS_APP_IDS'))),
);
appLinkRoutes.get('/assetlinks.json', (c) =>
  serve(c, androidAssetLinks(envString(c.env, 'APP_LINK_ANDROID'))),
);
