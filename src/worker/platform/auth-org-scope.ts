import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AuthContext, SessionAuth } from './auth-types.ts';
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

/** The fence for a named org: another org than the session's is not found. A session without a scope passes. */
export function assertScopeOrg(auth: AuthContext | undefined, orgId: string | null): void {
  const scope = scopeOrgOf(auth);
  if (scope === null) return;
  if (orgId !== scope) throw new NotFoundError();
  markOrgChecked(auth);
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

/**
 * Called when a session is admitted. A router-level guard runs before `register` stamps the route, so it sees no
 * declaration and refuses: a route behind one cannot be `scoped` or `open`.
 */
export function assertOrgSsoRoute(c: Context<AppBindings>, session: SessionAuth): void {
  if (!session.scopeOrg) return;
  if (!c.var.orgSso) throw orgSsoScope();
  // Fresh per admission: a store may hand the same object to two requests.
  session.orgCheck = { done: false };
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
