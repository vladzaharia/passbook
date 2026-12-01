/**
 * A sandbox key made right after a start over from the Sandbox page, held in memory until the shell's banner takes it:
 * once. Never storage, a URL or the DOM beyond that banner; cleared on sign-out.
 */
const held = new Map<string, { secret: string; at: number }>();
/** An untaken key does not outlive this: the banner takes it in seconds, or it never will. */
const KEEP_MS = 60_000;
const live = (orgId: string): string | null => {
  const k = held.get(orgId);
  if (k && Date.now() - k.at > KEEP_MS) held.delete(orgId);
  return held.get(orgId)?.secret ?? null;
};
const subs = new Set<() => void>();

export function holdFreshKey(orgId: string, secret: string): void {
  held.set(orgId, { secret, at: Date.now() });
  for (const sub of subs) sub();
}

/** The secret, once: a second call answers null. */
export function takeFreshKey(orgId: string): string | null {
  const secret = live(orgId);
  held.delete(orgId);
  return secret;
}

export const hasFreshKey = (orgId: string): boolean => live(orgId) !== null;

export const forgetFreshKeys = (): void => held.clear();

export function onFreshKey(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
