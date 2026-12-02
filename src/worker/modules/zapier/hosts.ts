/** The hosts a Zapier hook URL may name. Migration 0450 pins the same host in the database, so widening this needs a migration too. */
export const ZAPIER_HOOK_HOSTS: readonly string[] = ['hooks.zapier.com'];
