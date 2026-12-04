const DAY = 86_400_000;

/** A capped key stays a minute inside the cap, so a clock a little ahead of the server's still passes. */
export function expiresAt(days: string, cap?: number, now = Date.now()): number | null {
  if (days === 'never') return null;
  const at = now + Number(days) * DAY;
  return cap === undefined ? at : Math.min(at, now + cap * DAY - 60_000);
}

/** The first read route a key's scopes allow, for its test call. */
export function testRoute(scopes: readonly string[]): string {
  if (scopes.includes('passes:read')) return '/api/v1/passes';
  if (scopes.includes('scans:read')) return '/api/v1/scans';
  if (scopes.includes('platform:read')) return '/api/v1/platform/orgs';
  return '/api/v1/passes';
}
