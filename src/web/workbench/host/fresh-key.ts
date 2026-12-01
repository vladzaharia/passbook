/**
 * A sandbox key made right after a start over from the Sandbox page, held in memory for the shell's banner to show
 * once. Never storage, a URL or the DOM beyond that banner.
 */
const held = new Map<string, string>();
const subs = new Set<() => void>();

export function holdFreshKey(orgId: string, secret: string): void {
  held.set(orgId, secret);
  for (const sub of subs) sub();
}

export const freshKeyOf = (orgId: string): string | null => held.get(orgId) ?? null;

export function onFreshKey(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
