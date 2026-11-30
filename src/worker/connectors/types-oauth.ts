import type { Json } from '../../shared/contracts/common.ts';

/** Stored as credential kind `connector`; the core refreshes it before `expiresAt`. */
export interface OAuthTokenEnvelope {
  type: 'oauth';
  access: string;
  refresh: string | null;
  expiresAt: number | null;
}

/**
 * Endpoints for `auth: 'oauth2'`. The core owns the flow (state, PKCE, callback, refresh, revoke);
 * the client id and secret are Worker secrets named for the connector type.
 */
export interface ConnectorOAuth<C> {
  /**
   * Exact hostnames the authorize, token and revoke URLs may have. The platform client secret is sent to
   * these, so a URL that a connection's config can move to another host is refused at registration.
   */
  hosts: readonly string[];
  authorizeUrl(config: C): string;
  tokenUrl(config: C): string;
  revokeUrl?(config: C): string;
  scopes(config: C): string[];
  /** PKCE (S256) is on unless the vendor rejects it. */
  pkce?: boolean;
  /** For a vendor whose token response is not the standard shape. */
  parseToken?(body: Json, now: number): OAuthTokenEnvelope;
}
