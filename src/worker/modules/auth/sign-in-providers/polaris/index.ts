import { envString } from '../../../../platform/env.ts';
import { rolesFromGroups } from '../../service.ts';
import type { SignInProvider, SignInProviderMatch } from '../types.ts';

const ID = 'pocketid';

/** Active account with a Polaris ID identity that maps to at least one role. */
const POLARIS: SignInProviderMatch = {
  id: ID,
  label: 'Polaris ID',
  coversPasses: true,
  startPath: (next) =>
    next ? `/auth/oidc/start?next=${encodeURIComponent(next)}` : '/auth/oidc/start',
};

export const polarisProvider: SignInProvider = {
  id: ID,
  forSession: () => POLARIS,
  match(ctx, account) {
    if (account.status !== 'active' || account.pocketidGroups === null) return [];
    if (!envString(ctx.env, 'OIDC_ISSUER') || !envString(ctx.env, 'OIDC_CLIENT_ID')) return [];
    // No role ends at /auth/no-access; that address gets the email branch instead.
    if (
      rolesFromGroups(ctx.env, account.pocketidGroups, undefined, undefined, account.platformAdmin)
        .length === 0
    )
      return [];
    return [POLARIS];
  },
};
