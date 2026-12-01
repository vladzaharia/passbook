import type {
  OAUTH_OUTCOMES,
  OAuthRun,
} from '../../../shared/contracts/workbench-connection-tools.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const HOUR_MS = 3_600_000;

/** The mock provider's answer for one outcome: no network, no stored token. */
export function runOAuthMock(
  ctx: ServiceContext,
  outcome: (typeof OAUTH_OUTCOMES)[number],
): OAuthRun {
  const now = ctx.clock.now();
  const scopes = ['read', 'write'];
  const ok = { code: null, scopes, expiresAt: now + HOUR_MS };
  const none = { scopes: [], expiresAt: null };
  const table: Record<typeof outcome, OAuthRun> = {
    grant: { outcome, state: 'connected', ...ok, durationMs: 180 },
    refuse: { outcome, state: 'refused', code: 'access_denied', ...none, durationMs: 120 },
    expire: {
      outcome,
      state: 'expired',
      code: 'token_expired',
      scopes,
      expiresAt: now - 1000,
      durationMs: 150,
    },
    slow: { outcome, state: 'connected', ...ok, durationMs: 4200 },
    error: { outcome, state: 'failed', code: 'server_error', ...none, durationMs: 90 },
  };
  return table[outcome];
}
