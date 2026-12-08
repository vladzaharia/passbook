import { createRouter, register } from '../../platform/openapi.ts';
import { startOrgSso } from './flows.ts';
import { callbackOrgSso } from './sign-in.ts';

/** Mount at /auth. Browser redirects, not API: no spec. */
export const orgSsoAuthRoutes = createRouter();

register(
  orgSsoAuthRoutes,
  'auth',
  { method: 'get', path: '/org-sso/{slug}/start', summary: 'Start org sign-on', status: 302 },
  startOrgSso,
);
register(
  orgSsoAuthRoutes,
  'auth',
  { method: 'get', path: '/org-sso/callback', summary: 'Org sign-on callback', status: 302 },
  callbackOrgSso,
);
