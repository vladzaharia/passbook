const BASE = 'http://next.invalid';

/**
 * Pocket ID's end-session returns to a bare /login, so a sign-out-to-switch leaves its next here:
 * set by the logout POST, read once by the sign-in page (web/lib/session.ts), then cleared.
 */
export const NEXT_COOKIE = 'wallet-next';
export const NEXT_COOKIE_PATH = '/login';
export const NEXT_COOKIE_MAX_AGE_S = 300;

/** Same-origin relative path or null, shared by the Worker and the SPA. Absolute, protocol-relative and backslash forms are refused; a `setupCode` key is dropped, and under `/account` or beside that key the fragment goes too. */
const SETUP_KEY = /setup[-_]?code/i;
const HOLDER_AREA = /^\/account(?:[/?#]|%23|$)/i;

function decodeOnce(value: string): string {
  // Valid %XX triples only, so one malformed escape cannot stop the rest decoding.
  return value.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

/** Where a one-time code can ride: the holder area, or anything naming the setup key (plain, encoded or double encoded). */
function mayCarrySecret(input: string): boolean {
  const once = decodeOnce(input);
  return HOLDER_AREA.test(input) || [input, once, decodeOnce(once)].some((v) => SETUP_KEY.test(v));
}

export function safeNextPath(input: string | null | undefined): string | null {
  // Other flows keep their fragment through sign-in; a path that can carry a setup code loses it and a literal `%23`.
  const cut = input != null && mayCarrySecret(input);
  const raw = cut ? input.split(/#|%(?:25)*23/i, 1)[0] : input;
  if (!raw || raw.length > 512 || !raw.startsWith('/')) return null;
  if (raw.startsWith('//') || raw.includes('\\') || /\s/.test(raw)) return null;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  // URL parsing would resolve dot segments away, so inspect the raw path.
  const rawPath = raw.split('?', 1)[0] ?? '';
  if (rawPath.split('/').some((seg) => /^(\.|\.\.|%2e|%2e%2e|\.%2e|%2e\.)$/i.test(seg)))
    return null;
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  for (const key of [...url.searchParams.keys()]) {
    if (SETUP_KEY.test(key)) url.searchParams.delete(key);
  }
  return `${url.pathname}${url.search}${cut ? '' : url.hash}`;
}

/** Where a signed-in person lands: a safe `next`, else the console for admins, My passes for holders. */
export function homeFor(roles: readonly string[], next?: string | null): string {
  return safeNextPath(next) ?? (roles.includes('admin') ? '/admin' : '/');
}
