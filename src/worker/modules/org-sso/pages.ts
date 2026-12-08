import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  ORG_SSO_PAGE_COPY as COPY,
  type OrgSsoRefusal,
} from '../../../shared/copy/org-sso-sign-in.ts';
import type { AppBindings } from '../../platform/context.ts';
import { backToSignIn } from '../../ssr/error-page.tsx';
import { requestTheme } from '../../ssr/head.ts';
import type { HostedArt } from '../../ssr/hosted.ts';
import { loginPath } from '../auth/next.ts';
import { messagePage } from '../auth/pages.ts';

const ART: Record<OrgSsoRefusal, HostedArt> = {
  unavailable: 'no-access',
  expired: 'expired',
  cancelled: 'login',
  unverified: 'broken',
  provider: 'broken',
  ORG_SSO_NOT_MEMBER: 'no-access',
  ORG_SSO_IDENTITY_CONFLICT: 'no-access',
  ORG_SSO_ADMIN_REFUSED: 'no-access',
  ORG_SSO_EMAIL_UNVERIFIED: 'no-access',
  ORG_SSO_DOMAIN_NOT_CURRENT: 'no-access',
  tested: 'login',
};

/** One page per outcome of an org sign-on round trip, with a way back that keeps next. */
export function orgSsoPage(
  c: Context<AppBindings>,
  kind: OrgSsoRefusal,
  status: ContentfulStatusCode,
  next: string | null,
) {
  c.header('Cache-Control', 'no-store');
  const action =
    kind === 'tested' ? { label: COPY.done, href: '/admin' } : backToSignIn(loginPath(next));
  return c.html(
    messagePage(c.var.nonce, { ...COPY[kind], action, art: ART[kind] }, requestTheme(c)),
    status,
  );
}
