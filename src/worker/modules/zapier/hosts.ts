/** The hosts a Zapier hook URL may name: `ZAPIER_HOOK_HOSTS` (comma separated), else Zapier's. Migration 0450 pins the same host in the database, so widening this needs a migration too. */
export const DEFAULT_HOOK_HOSTS = ['hooks.zapier.com'];

export function hookHostsOf(env: object): string[] {
  const listed = (env as { ZAPIER_HOOK_HOSTS?: string }).ZAPIER_HOOK_HOSTS;
  const hosts = (listed ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return hosts.length > 0 ? hosts : DEFAULT_HOOK_HOSTS;
}
