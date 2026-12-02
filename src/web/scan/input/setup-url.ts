/**
 * The badge setup card URL (`/account/badges/setup?badge=<id>#<code>`). BO10 shares only the `setupCode` key
 * pattern (`capability-patterns.ts`, `next.ts`), not the path, so the path is matched here. It reads letters
 * and digits only, so a wedge layout that remaps `/` or `#`, control characters or percent-encoding do not hide it.
 */
const probe = (text: string): boolean =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .includes('accountbadgessetup');

export function isSetupUrl(text: string): boolean {
  if (probe(text)) return true;
  try {
    return probe(decodeURIComponent(text));
  } catch {
    return false;
  }
}

/** Whether any string inside a request body or query holds the setup URL. */
export function holdsSetupUrl(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return isSetupUrl(value);
  if (!value || typeof value !== 'object' || depth > 6) return false;
  return Object.values(value).some((v) => holdsSetupUrl(v, depth + 1));
}
