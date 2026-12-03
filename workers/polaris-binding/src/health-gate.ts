import { keyKind } from './claims.ts';
import type { Registry } from './registry.ts';
import type { ClientFacts, SignupFacts } from './types.ts';

/** A recorded group whose live name changed, or that is gone, is no longer the group the record meant. */
const STALE_GROUP = /^group_(name_mismatch|not_found):/;

/**
 * What stops the setup writes, the one predicate `requireSetup` throws on and the health read reports as
 * `setupBlock`: the deployment's own settings, and a recorded group that was renamed or deleted. Every other
 * Polaris ID configuration reason is left for setup to fix. With no group recorded there is nothing to compare.
 */
export function setupBlockers(
  unsafe: readonly string[],
  registry: Pick<Registry, 'entries'> | null,
  envReasons: readonly string[],
): string[] {
  if (envReasons.length) return [...envReasons];
  return registry?.entries.length ? unsafe.filter((x) => STALE_GROUP.test(x)) : [];
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The policy keys and counts only: never a host, an address or a password. */
export function signupFacts(cfg: Record<string, string>): SignupFacts | null {
  const { allowUserSignups: a, emailVerification: e } = cfg;
  if (!['disabled', 'withToken', 'open'].includes(a ?? '')) return null;
  if (!['disabled', 'optional', 'required'].includes(e ?? '')) return null;
  let defaultGroups = 0;
  try {
    const parsed: unknown = JSON.parse(cfg.signupDefaultUserGroupIDs ?? '[]');
    if (Array.isArray(parsed)) defaultGroups = parsed.length;
  } catch {
    defaultGroups = 0;
  }
  return {
    allowUserSignups: a as SignupFacts['allowUserSignups'],
    emailVerification: e as SignupFacts['emailVerification'],
    requireUserEmail: cfg.requireUserEmail === 'true',
    emailsVerified: cfg.emailsVerified === 'true',
    defaultGroups,
    mail: Boolean(cfg.smtpHost?.trim() && cfg.smtpFrom?.trim()),
  };
}

export function clientFacts(
  c: Record<string, unknown>,
  registry: Pick<Registry, 'entries'>,
  clientId: string,
  allowed: unknown[],
): ClientFacts {
  return {
    name: text(c.name),
    id: clientId,
    restricted: c.isGroupRestricted === true,
    allowedRoles: [
      ...new Set(registry.entries.filter((e) => allowed.includes(e.id)).map((e) => e.role)),
    ],
    logo: c.hasLogo === true,
    callbacks: Array.isArray(c.callbackURLs) ? c.callbackURLs.length : 0,
  };
}

/** Signup default claims land on every new account: one holding a managed key is a warning. */
export function defaultClaimsManaged(raw: string | undefined, claimKeys: string[]): boolean {
  if (!raw) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return (
      Array.isArray(parsed) &&
      parsed.some(
        (c) =>
          typeof (c as { key?: unknown })?.key === 'string' &&
          keyKind((c as { key: string }).key, claimKeys),
      )
    );
  } catch {
    return false;
  }
}
