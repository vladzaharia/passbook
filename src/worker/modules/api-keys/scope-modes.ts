import {
  auditScopeAllowed,
  LIVE_ONLY_SCOPES,
  TEST_ONLY_SCOPES,
} from '../../../shared/contracts/api-keys.ts';
import { ValidationError } from '../../platform/errors.ts';
import { orgIsDeveloper } from '../orgs/repo-entitlements.ts';

/** Review and release work with Test keys only; a Live key never holds them, named or through a role. */
export function assertTestOnlyScopes(scopes: readonly string[], mode: 'live' | 'test'): void {
  const over = scopes.filter((s) => (TEST_ONLY_SCOPES as readonly string[]).includes(s));
  if (mode === 'live' && over.length)
    throw invalid(`${over.join(', ')} work with Test keys only.`, 'API_KEY_SCOPE_TEST_ONLY');
}

/** Billing has no mode: a Test key holding a money scope would move Live money. */
export function assertLiveOnlyScopes(scopes: readonly string[], mode: 'live' | 'test'): void {
  const over = scopes.filter((s) => (LIVE_ONLY_SCOPES as readonly string[]).includes(s));
  if (mode === 'test' && over.length)
    throw new ValidationError(
      `${over.join(', ')} works with Live keys only.`,
      [{ path: 'scopes', message: `${over.join(', ')} works with Live keys only.` }],
      'API_KEY_SCOPE_LIVE_ONLY',
    );
}

/** A personal key never holds a money scope, whoever mints it: money moves through a service key an integrations manager made. */
export function assertNoPersonalMoneyScopes(scopes: readonly string[], kind: string): void {
  const over = scopes.filter((s) => (LIVE_ONLY_SCOPES as readonly string[]).includes(s));
  if (kind === 'personal' && over.length)
    throw new ValidationError(
      `${over.join(', ')} is held by a service key only.`,
      [{ path: 'scopes', message: `${over.join(', ')} is held by a service key only.` }],
      'API_KEY_SCOPE_SERVICE_ONLY',
    );
}

/** Reading the audit log shows Live and Test rows alike (the log has no mode), so only a Live key holds it, or a developer sandbox key (Test only). */
export async function assertAuditScope(
  db: D1Database,
  orgId: string | null,
  scopes: readonly string[],
  mode: 'live' | 'test',
): Promise<void> {
  if (!scopes.includes('audit:read') || mode === 'live') return;
  if (auditScopeAllowed(mode, orgId !== null && (await orgIsDeveloper(db, orgId)))) return;
  throw invalid('audit:read works with Live keys only.', 'API_KEY_SCOPE_LIVE_ONLY');
}

/** `zapier:hooks` is made by the connection's own route, bound to that connection, and never by the generic mint. */
export function assertNoConnectionScope(scopes: readonly string[]): void {
  if (scopes.includes('zapier:hooks'))
    throw new ValidationError(
      'zapier:hooks is made from the Zapier connection.',
      [{ path: 'scopes', message: 'zapier:hooks is made from the Zapier connection.' }],
      'API_KEY_SCOPE_CONNECTION_BOUND',
    );
}

export const invalid = (message: string, code: string, path = 'scopes') =>
  new ValidationError(message, [{ path, message }], code);
