/**
 * A sandbox key made right after a start over from the Sandbox page, held in memory until the shell's banner takes it:
 * once. Never storage, a URL or the DOM beyond that banner; cleared on sign-out.
 */
const held = new Map<string, string>();
const subs = new Set<() => void>();

export function holdFreshKey(orgId: string, secret: string): void {
  held.set(orgId, secret);
  for (const sub of subs) sub();
}

/** The secret, once: a second call answers null. */
export function takeFreshKey(orgId: string): string | null {
  const secret = held.get(orgId) ?? null;
  held.delete(orgId);
  return secret;
}

export const hasFreshKey = (orgId: string): boolean => held.has(orgId);

export const forgetFreshKeys = (): void => held.clear();

export function onFreshKey(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
