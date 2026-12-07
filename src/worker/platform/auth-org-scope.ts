import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AuthContext, AuthStores, SessionAuth } from './auth-types.ts';
import type { AppBindings } from './context.ts';
import { AppError, ForbiddenError, NotFoundError } from './errors.ts';
import type { OrgSsoDecl, RouteAuth } from './route-auth-spec.ts';

// Org sign-on fence. A session with `scopeOrg` acts in that org alone. Layer 1: a route must declare it
// (`RouteAuth.orgSso`), else 403 ORG_SSO_SCOPE. Layer 2: every org check refuses another org with 404. A
// request that finishes with no org check having run is a fault (500 ORG_SSO_UNCHECKED). Layer 3 is SQL (R2a2).

/** The org a session is fenced to, or null for every other principal. */
export const scopeOrgOf = (auth: AuthContext | undefined): string | null =>
  auth?.kind === 'session' ? (auth.scopeOrg ?? null) : null;

/** Records that an org check ran for this request. */
export function markOrgChecked(auth: AuthContext | undefined): void {
  if (auth?.kind === 'session' && auth.orgCheck) auth.orgCheck.done = true;
}

/**
 * The fence for a named org: another org than the session's is not found. A session without a scope passes.
 * `mark: false` only validates a hint the caller supplied (`?orgId`): it does not count as the org check.
 */
export function assertScopeOrg(
  auth: AuthContext | undefined,
  orgId: string | null,
  mark = true,
): void {
  const scope = scopeOrgOf(auth);
  if (scope === null) return;
  if (orgId !== scope) throw new NotFoundError();
  if (mark) markOrgChecked(auth);
}

export const orgSsoScope = (): ForbiddenError =>
  new ForbiddenError("This sign-in can't do that. Use your own account.", 'ORG_SSO_SCOPE');

/** What a route declares: its own `orgSso`, or `scoped` for a tenant route with a capability (`tenantAuthorityOf` proves it). */
export function orgSsoOf(auth: RouteAuth | undefined): OrgSsoDecl | undefined {
  if (!auth || 'platform' in auth) return undefined;
  if (auth.orgSso) return auth.orgSso;
  return 'scope' in auth && auth.capability && auth.session !== 'admin' ? 'scoped' : undefined;
}

/** For the route inventory: `undecided` is a session-capable route that says nothing (refused until it does); `none` takes no org sign-on. */
export function orgSsoStatusOf(auth: RouteAuth | undefined): OrgSsoDecl | 'undecided' | 'none' {
  if (!auth || 'platform' in auth || ('session' in auth && auth.session === 'admin')) return 'none';
  return orgSsoOf(auth) ?? 'undecided';
}

/** First in a route's chain: states the declaration before any guard reads it. */
export const stampOrgSso = (decl: OrgSsoDecl | undefined): MiddlewareHandler<AppBindings> =>
  createMiddleware<AppBindings>(async (c, next) => {
    if (decl) c.set('orgSso', decl);
    await next();
  });

/** Requests whose handler may resolve an org sign-on session without a route declaration (`GET /session`, sign-out). */
const unfenced = new WeakSet<object>();
export const allowOrgSsoSession = (c: Context<AppBindings>): void => {
  unfenced.add(c);
};

/**
 * Called when a session is admitted. A router-level guard runs before `register` stamps the route, so it sees no
 * declaration and refuses: a route behind one cannot be `scoped` or `open`.
 */
export function assertOrgSsoRoute(c: Context<AppBindings>, session: SessionAuth): void {
  if (session.scopeOrg && !c.var.orgSso) throw orgSsoScope();
}

/**
 * The session store with layer 1 built in, as `scopeAppSessions` does for app sessions: every cookie-session
 * resolution (a guard, a handler, the scanner's own credential path) refuses an org sign-on session unless the
 * route declared it. The record of which org was checked is made here, per request, on a copy of the principal:
 * a store may hand one object to many requests, and a caller-chosen `?orgId` never satisfies it.
 * An org sign-on row holds the `user` role alone; any other is refused, so no admin bypass can apply to it.
 */
export function fenceOrgSessions(c: Context<AppBindings>, stores: AuthStores): AuthStores {
  return {
    ...stores,
    sessions: {
      resolve: async (cookieValue) => {
        const session = await stores.sessions.resolve(cookieValue);
        if (!session?.scopeOrg) return session;
        if (!(c.var.orgSso || unfenced.has(c))) throw orgSsoScope();
        if (session.roles.length !== 1 || session.roles[0] !== 'user') throw orgSsoScope();
        const scope = { orgId: session.scopeOrg, check: { done: false } };
        c.set('orgScope', scope);
        return { ...session, orgCheck: scope.check };
      },
    },
  };
}

/** The route finished for an org sign-on session on a `scoped` route and no org check ran. */
export function orgSsoUnchecked(
  principal: AuthContext | undefined,
  decl: OrgSsoDecl | undefined,
): boolean {
  return (
    decl === 'scoped' &&
    principal?.kind === 'session' &&
    !!principal.scopeOrg &&
    !principal.orgCheck?.done
  );
}

export const orgSsoUncheckedError = (): AppError =>
  new AppError('ORG_SSO_UNCHECKED', 500, 'The organization was not verified.');

/**
 * Every file that compares a sign-in method (`amr`) with a literal, and what it does with an org sign-on
 * session (`amr-literals.test.ts` fails on an unlisted file). A site that tests `=== 'oidc'` already refuses
 * `org_sso`; widening one is the named package's job, never done in passing.
 */
export type AmrSiteClass =
  | 'refuse' // Polaris ID or the account owner only, for good
  | 'refuse-until-R2c' // the console's scan, asset, approval and workbench paths
  | 'refuse-until-R2b2' // step-up and the sign-in guard
  | 'widened' // a contract or parser that carries `org_sso`
  | 'scoped-sql' // proves one org in SQL (`tools/check-session-sql.ts`)
  | 'not-amr'; // a literal list that is not a sign-in method
export const AMR_SITES: Record<string, { class: AmrSiteClass; why: string }> = {
  'src/shared/spaces.ts': {
    class: 'refuse-until-R2b2',
    why: 'space access reads oidc; org_sso gets its branch with the flow',
  },
  'src/shared/contracts/session.ts': { class: 'widened', why: 'session response' },
  'src/shared/contracts/users.ts': { class: 'widened', why: 'sign-in methods and session rows' },
  'src/shared/contracts/me.ts': { class: 'not-amr', why: 'email verification source' },
  'src/shared/contracts/status.ts': { class: 'not-amr', why: 'component kind' },
  'src/worker/modules/delivery/issuance-context.ts': {
    class: 'widened',
    why: 'queue payload parses an org_sso session',
  },
  'src/worker/modules/scan/live-actor-schema.ts': {
    class: 'widened',
    why: 'live actor payload parses an org_sso session',
  },
  'src/worker/platform/repo-session-strength-sql.ts': {
    class: 'scoped-sql',
    why: 'the SQL helpers',
  },
  'src/worker/platform/authority-staff-link.ts': {
    class: 'scoped-sql',
    why: 'staff link proves the link org',
  },
  'src/worker/platform/authority-principal.ts': { class: 'scoped-sql', why: 'membership proof' },
  'src/worker/modules/passes/repo-authority.ts': { class: 'scoped-sql', why: 'pass write proof' },
  'src/worker/modules/org-lifecycle/repo.ts': {
    class: 'scoped-sql',
    why: 'never passes the strong set',
  },
  'src/worker/modules/developer/repo-grants.ts': {
    class: 'scoped-sql',
    why: 'sandbox grants: never held',
  },
  'src/worker/modules/developer/repo-grants-reset.ts': {
    class: 'scoped-sql',
    why: 'sandbox grants: never held',
  },
  'src/worker/platform/auth.ts': { class: 'refuse', why: 'oidc-only guard' },
  'src/worker/platform/auth-workbench.ts': {
    class: 'refuse-until-R2c',
    why: 'workbench context resolves scopeOrg later',
  },
  'src/worker/platform/sign-in-guard.ts': {
    class: 'refuse-until-R2b2',
    why: 'step-up and break-glass routing',
  },
  'src/worker/modules/idp/operations.ts': {
    class: 'refuse',
    why: 'IdP operations: Polaris ID only',
  },
  'src/worker/modules/idp/repo-sources.ts': {
    class: 'refuse',
    why: 'IdP sources: Polaris ID only',
  },
  'src/worker/modules/idp/scim-effects.ts': { class: 'refuse', why: 'ends Polaris sessions only' },
  'src/worker/modules/me/service-account.ts': {
    class: 'refuse',
    why: 'account sessions list: personal',
  },
  'src/worker/modules/me/service-help.ts': { class: 'refuse', why: 'account recovery: personal' },
  'src/worker/modules/users/repo.ts': { class: 'refuse', why: 'primary email set by Polaris ID' },
  'src/worker/modules/api-keys/platform-key.ts': {
    class: 'refuse',
    why: 'platform keys: Polaris ID only',
  },
  'src/worker/modules/auth/account-claims.ts': {
    class: 'refuse',
    why: 'account claim by the owner',
  },
  'src/worker/modules/auth/repo-sessions.ts': {
    class: 'refuse',
    why: 'per-method revocation never touches org_sso',
  },
  'src/worker/modules/auth/repo.ts': { class: 'refuse', why: 'primary email proof' },
  'src/worker/modules/auth/session-refusal.ts': { class: 'refuse', why: 'break-glass reason only' },
  'src/worker/modules/auth/session-handlers.ts': {
    class: 'refuse',
    why: 'IdP sign-out link only for oidc',
  },
  'src/worker/modules/developer/routes.ts': {
    class: 'refuse-until-R2c',
    why: 'developer space gate',
  },
  'src/worker/modules/identities/access.ts': {
    class: 'refuse-until-R2c',
    why: 'own Apple identity access',
  },
  'src/worker/modules/scan/asset-authority.ts': { class: 'refuse-until-R2c', why: 'scan assets' },
  'src/worker/modules/scan/approval-pin.ts': { class: 'refuse-until-R2c', why: 'approval step-up' },
  'src/worker/modules/scan/staff-link-join.ts': {
    class: 'refuse-until-R2c',
    why: 'staff link join',
  },
  'src/worker/modules/scan/live-attachment.ts': {
    class: 'refuse-until-R2c',
    why: 'live socket attachment',
  },
  'src/worker/modules/scan/live-auth-guards.ts': {
    class: 'refuse-until-R2c',
    why: 'live socket guard',
  },
};
/** Producers of sessions, exempt by name: they read the method they create. */
export const AMR_EXEMPT = [
  'src/shared/sign-in.ts',
  'src/worker/modules/auth/sessions.ts',
  'src/worker/modules/auth/service.ts',
];
