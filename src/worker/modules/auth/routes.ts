import {
  LogoutQuerySchema,
  MagicLinkRequestSchema,
  NativeReturnQuerySchema,
  NativeStartQuerySchema,
  OidcStartQuerySchema,
  OkSchema,
  SessionResponseSchema,
  SignInRequestSchema,
  SignInResponseSchema,
} from '../../../shared/contracts/index.ts';
import { defaultBodyLimit, limitBody } from '../../platform/body-limit.ts';
import { sameOriginOnly } from '../../platform/csrf.ts';
import { BadRequestError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ownRoutesOnly } from '../../platform/router-scope.ts';
import { breakglassForm, breakglassSignIn } from './breakglass-handlers.ts';
import { continueSignIn } from './continue-handler.ts';
import { confirmMagic, consumeMagic, requestMagic } from './magic-handlers.ts';
import { resendMagic } from './magic-resend.ts';
import { nativeFallback, nativeGuard, refuseWebSignInInShell } from './native-guard.ts';
import { exchangeNative, returnNative, startNative } from './native-handlers.ts';
import { clientMetadataDocument } from './oidc-cimd.ts';
import { callbackOidc, noAccess, startOidc } from './oidc-handlers.ts';
import { getSession, logout } from './session-handlers.ts';
<<<<<<< HEAD
import { signIn } from './sign-in-handlers.ts';
||||||| 9b19da170
=======
import { stepUpDone } from './step-up-done.ts';
>>>>>>> origin/wp/step-up-server

/** /auth */
// The default body limit is mounted below, after the native guard, so an oversized native body is refused with the native page too.
export const authRoutes = createRouter({ bodyLimit: false });
authRoutes.use('/native/*', nativeGuard);
authRoutes.use('*', ownRoutesOnly(authRoutes, defaultBodyLimit()));
authRoutes.use('/magic/*', sameOriginOnly);
authRoutes.use('/logout', sameOriginOnly);
authRoutes.use('/magic/*', limitBody(16 * 1024));
authRoutes.use('/sign-in', sameOriginOnly);
authRoutes.use('/sign-in', limitBody(16 * 1024));
// A web sign-in from inside the app's WebView is refused (a hint; the session's client is the control).
for (const path of ['/oidc/start', '/sign-in', '/magic/request', '/magic/consume', '/breakglass'])
  authRoutes.use(path, refuseWebSignInInShell);
authRoutes.use('/breakglass', sameOriginOnly);
authRoutes.use('/breakglass', limitBody(4 * 1024));
// Not same-origin: the app's own load has no Origin. The handler's guards take its place.
authRoutes.use('/native/exchange', limitBody(2 * 1024));
register(
  authRoutes,
  'auth',
  {
    method: 'get',
    path: '/oidc/start',
    summary: 'Start Polaris ID sign-in',
    query: OidcStartQuerySchema,
    status: 302,
  },
  startOidc,
);
register(
  authRoutes,
  'auth',
  { method: 'get', path: '/oidc/callback', summary: 'Polaris ID callback', status: 302 },
  callbackOidc,
);
register(
  authRoutes,
  'auth',
  {
    method: 'get',
    path: '/oidc/client-metadata.json',
    summary: 'Client ID Metadata Document for Polaris ID (when OIDC_CLIENT_ID is its URL)',
  },
  clientMetadataDocument,
);
const invalidNative = () =>
  new BadRequestError('Invalid sign-in request.', 'NATIVE_REQUEST_INVALID');
register(
  authRoutes,
  'auth',
  {
    method: 'get',
    path: '/native/start',
    summary: 'Start Polaris ID sign-in for the native staff app',
    query: NativeStartQuerySchema,
    status: 302,
    public: true,
    invalid: invalidNative,
  },
  startNative,
);
register(
  authRoutes,
  'auth',
  {
    method: 'get',
    path: '/native/return',
    summary: 'Hand the sign-in code to the native staff app (HTML)',
    query: NativeReturnQuerySchema,
    public: true,
    invalid: invalidNative,
  },
  returnNative,
);
// No `body` in the spec: the app posts a form from its WebView.
register(
  authRoutes,
  'auth',
  {
    method: 'post',
    path: '/native/exchange',
    summary: 'Trade a native sign-in code for a session',
    status: 303,
    public: true,
  },
  exchangeNative,
);
// Anything else under /auth/native/ (an unknown path, a wrong method) gets the native page, not the 404 one.
authRoutes.all('/native/*', nativeFallback);
register(
  authRoutes,
  'auth',
  { method: 'get', path: '/no-access', summary: 'No access page for a Polaris ID (HTML)' },
  noAccess,
);
register(
  authRoutes,
  'auth',
  {
    method: 'get',
    path: '/step-up/done',
    summary: 'Step-up sign-in window finished (HTML; reports back to the opener)',
  },
  stepUpDone,
);
register(
  authRoutes,
  'auth',
  {
    method: 'post',
    path: '/magic/request',
    summary: 'Request a magic link (always 202)',
    body: MagicLinkRequestSchema,
    status: 202,
    response: OkSchema,
  },
  requestMagic,
);
register(
  authRoutes,
  'auth',
  {
    method: 'get',
    path: '/sign-in/continue',
    summary: "Continue at the signed-in session's own sign-in provider",
    query: OidcStartQuerySchema,
    status: 302,
  },
  continueSignIn,
);
register(
  authRoutes,
  'auth',
  {
    method: 'post',
    path: '/sign-in',
    summary: 'Email-first sign-in: email, redirect to an SSO provider, or choose',
    body: SignInRequestSchema,
    status: 200,
    response: SignInResponseSchema,
  },
  signIn,
);
register(
  authRoutes,
  'auth',
  { method: 'get', path: '/magic', summary: 'Confirm page for a magic link (HTML)' },
  confirmMagic,
);
// No `body` in the spec: the confirm page posts a form, the login page posts JSON.
register(
  authRoutes,
  'auth',
  { method: 'post', path: '/magic/consume', summary: 'Consume a magic link or code', status: 302 },
  consumeMagic,
);
register(
  authRoutes,
  'auth',
  { method: 'post', path: '/magic/resend', summary: 'Email a new link for a dead one (HTML)' },
  resendMagic,
);
register(
  authRoutes,
  'auth',
  { method: 'post', path: '/logout', summary: 'Sign out', query: LogoutQuerySchema, status: 302 },
  logout,
);

register(
  authRoutes,
  'auth',
  { method: 'get', path: '/breakglass', summary: 'Break-glass admin sign-in form (HTML)' },
  breakglassForm,
);
register(
  authRoutes,
  'auth',
  { method: 'post', path: '/breakglass', summary: 'Break-glass admin sign-in', status: 302 },
  breakglassSignIn,
);

/** /api/v1/session */
export const sessionRoutes = createRouter();
register(
  sessionRoutes,
  'session',
  {
    method: 'get',
    path: '/',
    summary: 'Current session, roles and CSRF token',
    response: SessionResponseSchema,
  },
  async (c: Parameters<typeof getSession>[0]) => c.json(await getSession(c)),
);
