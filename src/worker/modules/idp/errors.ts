import { AppError } from '../../platform/errors.ts';
import type { Logger } from '../../platform/log.ts';
import { IDP_CODES, type IdpCode } from './types.ts';

const CODE = /^(IDP_[A-Z_]+): ?/;

export const IDP_UNAVAILABLE_MESSAGE = 'Polaris ID is not reachable. Try again in a few minutes.';

const codeOfMessage = (error: unknown): string | undefined =>
  CODE.exec(error instanceof Error ? error.message : '')?.[1];

/** The binding's code behind a mapped error (kept as its `cause`), or null for anything else. */
export function idpCodeOf(error: unknown): IdpCode | null {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; depth++) {
    const code = codeOfMessage(e);
    if (code && (IDP_CODES as readonly string[]).includes(code)) return code as IdpCode;
    e = e.cause;
  }
  return null;
}

/** The reason after the binding's code (`client_lockout`, `no_scim_provider`, `role_unplaced:console`), or null. Reasons are stable words, never ids or Polaris ID text. */
export function idpReasonOf(error: unknown): string | null {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; depth++) {
    const reason = /^IDP_[A-Z_]+: ?([a-z][a-z_]*(?::[a-z0-9_]+)?)$/.exec(e.message)?.[1];
    if (reason) return reason;
    e = e.cause;
  }
  return null;
}

/** Maps an RPC failure to an AppError. The binding sends its code as the message prefix; its text never reaches users, but the error keeps it as `cause`. */
export function mapIdpError(error: unknown, log?: Logger): AppError {
  if (error instanceof AppError) return error;
  const code = codeOfMessage(error);
  const cause = { cause: error };
  switch (code) {
    case 'IDP_BUDGET':
      return new AppError(
        'IDP_BUDGET',
        429,
        'Too many Polaris ID changes today. Try again tomorrow.',
        {
          ...cause,
          headers: { 'retry-after': '3600' },
        },
      );
    case 'IDP_REFUSED':
      return new AppError(
        'IDP_REFUSED',
        403,
        'Polaris ID refused this change. Ask the PassBook owner.',
        cause,
      );
    case 'IDP_NOT_FOUND':
      // Only the missing SCIM connection has a sentence of its own: it is a setup step, not a race.
      if (idpReasonOf(error) === 'no_scim_provider')
        return new AppError(
          'IDP_SCIM_MISSING',
          404,
          'Polaris ID has no user sync for PassBook yet. Set it up first.',
          cause,
        );
      return new AppError('IDP_CONFLICT', 409, 'Polaris ID changed. Try again.', cause);
    case 'IDP_CONFLICT':
      return new AppError('IDP_CONFLICT', 409, 'Polaris ID changed. Try again.', cause);
    case 'IDP_CLIENT':
      return new AppError(
        'IDP_CLIENT',
        409,
        "PassBook's Polaris ID app needs a change first. Check setup.",
        cause,
      );
    case 'IDP_SCIM_FOREIGN':
      return new AppError(
        'IDP_SCIM_FOREIGN',
        409,
        'Polaris ID sends users somewhere other than PassBook. Ask the PassBook owner.',
        cause,
      );
    case 'IDP_FROZEN':
      return new AppError(
        'IDP_FROZEN',
        503,
        'Polaris ID changes are paused. Ask the PassBook owner.',
        cause,
      );
    case 'IDP_NOT_MANAGED':
      return new AppError(
        'IDP_NOT_MANAGED',
        409,
        "PassBook doesn't manage this Polaris ID account.",
        cause,
      );
    case 'IDP_IN_USE':
      return new AppError('IDP_IN_USE', 409, 'This group still has members or apps.', cause);
    case 'IDP_DRIFT':
      log?.error('idp.unavailable', { code: 'IDP_DRIFT' });
      return new AppError(
        'IDP_DRIFT',
        503,
        'Polaris ID changed while saving. Check and try again.',
        cause,
      );
    case 'IDP_BREAKER':
      log?.error('idp.breaker', { code: 'IDP_BREAKER' });
      return new AppError('IDP_UNAVAILABLE', 503, IDP_UNAVAILABLE_MESSAGE, cause);
    default:
      // IDP_AUTH, IDP_UPSTREAM, IDP_UNSAFE_CONFIG, IDP_MISCONFIGURED and anything unknown.
      log?.error('idp.unavailable', { code: code ?? 'IDP_UNKNOWN' });
      return new AppError('IDP_UNAVAILABLE', 503, IDP_UNAVAILABLE_MESSAGE, cause);
  }
}
