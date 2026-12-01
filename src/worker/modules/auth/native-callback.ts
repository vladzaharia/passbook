import type { Context } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requestTheme } from '../../ssr/head.ts';
import { nativeRefusalPage } from './native-pages.ts';
import { sealNativeFlow } from './native-service.ts';
import type { OidcClaims } from './service.ts';

/**
 * The end of a native flow's callback, in the system browser: the claims are sealed into the flow
 * and a one-time code goes back to the app. No cookie is set here, and nothing signs in.
 */
export async function finishNativeCallback(
  c: Context<AppBindings>,
  ctx: ServiceContext,
  nativeId: string,
  /** Whether the passkey requirement (`OIDC_REQUIRE_AMR`) is on: a native sign-in never completes without it. */
  amrRequired: boolean,
  claims: OidcClaims & { authTime?: number },
) {
  c.header('Cache-Control', 'no-store');
  if (!amrRequired) {
    ctx.log.error('auth.native_unavailable', { code: 'NATIVE_AMR_UNSET' });
    const page = nativeRefusalPage(c.var.nonce, 'NATIVE_UNAVAILABLE', requestTheme(c));
    return c.html(page.html, page.status);
  }
  const sealed = await sealNativeFlow(ctx, nativeId, claims);
  if (!sealed) {
    ctx.log.warn('auth.native_refused', { code: 'NATIVE_FLOW_GONE' });
    const page = nativeRefusalPage(c.var.nonce, 'NATIVE_CODE_INVALID', requestTheme(c));
    return c.html(page.html, page.status);
  }
  const to = new URL('/auth/native/return', c.env.PUBLIC_BASE_URL);
  to.searchParams.set('code', sealed.code);
  to.searchParams.set('state', sealed.state);
  return c.redirect(to.toString(), 302);
}
