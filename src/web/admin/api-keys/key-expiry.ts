const DAY = 86_400_000;

/** A capped key stays a minute inside the cap, so a clock a little ahead of the server's still passes. */
export function expiresAt(days: string, cap?: number, now = Date.now()): number | null {
  if (days === 'never') return null;
  const at = now + Number(days) * DAY;
  return cap === undefined ? at : Math.min(at, now + cap * DAY - 60_000);
}

/** The route a key's test call reads: it answers for every key, whatever its scopes or role. */
export const TEST_ROUTE = '/api/v1/api-keys/me';
