import { ValidationError } from '../../platform/errors.ts';
import { assertSafeUrl } from '../../platform/safe-fetch.ts';

/**
 * The static rules (https, port 443, no credentials, no IP literal, no platform host) plus a
 * canonical form. The caller still resolves the host at save time and `createSafeFetch` repeats
 * both checks on every attempt.
 */
export function normalizeEndpointUrl(raw: string, platformHosts: string[]): string {
  const url = assertSafeUrl(raw, platformHosts);
  // A root-dot host (`example.com.`) is refused outright, so no later comparison can be fooled by it.
  if (url.hostname.endsWith('.'))
    throw new ValidationError('The host is not allowed.', [], 'UNSAFE_URL');
  url.hash = '';
  return url.href;
}

/** Logs and audit carry the host only: the path is a bearer secret for catch-hook URLs. */
export function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

/** Receivers that give each customer a subdomain outside the public suffix list: they stay keyed by full host. */
const MULTI_TENANT_SUFFIXES = [
  'm.pipedream.net',
  'n8n.cloud',
  'make.com',
  'webhook.office.com',
  'inngest.com',
];

/**
 * The key a destination's send budget is shared under: the registrable domain (eTLD+1), so every
 * subdomain of one site draws on one budget. Private suffixes (`github.io`) and the multi-tenant
 * receivers above stay separate hosts; IP literals, `localhost` and anything with no registrable
 * domain key as themselves.
 */
export async function budgetHostOf(url: string): Promise<string> {
  const host = hostOf(url);
  if (MULTI_TENANT_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) return host;
  // Lazy: the public-suffix trie is ~250 KB and only delivery budgets need it.
  const { getDomain } = await import('tldts');
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

/** What a reader sees: the host, then `/…` when there is a path (it may hold a token). */
export function maskUrl(url: string): string {
  const { hostname, pathname } = new URL(url);
  return pathname === '/' ? hostname : `${hostname}/…`;
}
