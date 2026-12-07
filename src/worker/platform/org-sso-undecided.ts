/**
 * Routes a session can reach that declare nothing about org sign-on, so an org sign-on session is refused
 * (403 ORG_SSO_SCOPE). Shrink-only: declare a route (`orgSso`, or a `capability` that tenantAuthorityOf proves) and
 * take it off; a new route never joins. Read by org-sso-inventory.test.ts.
 */
export const ORG_SSO_UNDECIDED: readonly string[] = [];
